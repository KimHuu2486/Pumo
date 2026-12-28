"""Compile one stateless recognition graph per process. No user content is persisted."""

from enum import StrEnum
from time import time_ns
from typing import NotRequired, TypedDict

from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph
from langgraph.runtime import Runtime

from pumi.providers.gemini import Gemini
from pumi.schemas import (
    InterpretRequest,
    NarrateRequest,
    NarrateResult,
    ReceiptRequest,
    StepRequest,
    StepResult,
    TextRequest,
    TextResult,
)


class Operation(StrEnum):
    """Endpoint-selected operations from the internal v1 contract."""

    INTERPRET = "interpret"
    TEXT = "recognizeText"
    RECEIPT = "recognizeReceipt"
    NARRATE = "narrate"
    STEP = "agentStep"


class RecognitionState(TypedDict):
    """Per-call metadata and result. Never include credentials in graph state."""

    operation: Operation
    deadline_ms: int
    error: NotRequired[str]
    result: NotRequired[TextResult | NarrateResult | StepResult]


def check_deadline(state: RecognitionState) -> dict[str, str]:
    """Check the absolute deadline in state before any provider work.

    Returns: A terminal error for an expired request or an empty update.
    """
    if state["deadline_ms"] <= time_ns() // 1_000_000:
        return {"error": "DEADLINE_EXCEEDED"}
    return {}


def select_operation(state: RecognitionState) -> str:
    """Route state using the HTTP operation instead of model inference.

    Returns: The destination node name or the end marker.
    """
    return END if "error" in state else state["operation"].value


def build_graph(provider: Gemini) -> CompiledStateGraph:
    """Build v1 branches with a shared provider, without a checkpointer or retries.

    Returns: A compiled graph reusable across requests.
    """

    async def interpret(state: RecognitionState, runtime: Runtime[InterpretRequest]) -> dict:
        """Classify runtime input for the current state.

        Returns: The validated intent.
        """
        return {"result": await provider.interpret(runtime.context)}

    async def recognize_text(state: RecognitionState, runtime: Runtime[TextRequest]) -> dict:
        """Extract one draft from runtime input for the current state.

        Returns: The validated amount and direction.
        """
        return {"result": await provider.recognize_text(runtime.context)}

    async def recognize_receipt(state: RecognitionState, runtime: Runtime[ReceiptRequest]) -> dict:
        """Read the image from runtime without placing it in graph state.

        Returns: The normalized receipt for this invocation.
        """
        return {"result": await provider.recognize_receipt(runtime.context)}

    async def narrate(state: RecognitionState, runtime: Runtime[NarrateRequest]) -> dict:
        """Rephrase the masked answer from runtime for the current state.

        Returns: The verified narration.
        """
        return {"result": await provider.narrate(runtime.context)}

    async def agent_step(state: RecognitionState, runtime: Runtime[StepRequest]) -> dict:
        """Run one model step from runtime for the current state.

        Returns: Requested calls or the final text.
        """
        return {"result": await provider.step(runtime.context)}

    graph = StateGraph(RecognitionState)
    graph.add_node("check_deadline", check_deadline)
    graph.add_edge(START, "check_deadline")
    graph.add_node(Operation.INTERPRET.value, interpret)
    graph.add_node(Operation.TEXT.value, recognize_text)
    graph.add_node(Operation.RECEIPT.value, recognize_receipt)
    graph.add_node(Operation.NARRATE.value, narrate)
    graph.add_node(Operation.STEP.value, agent_step)
    for operation in Operation:
        graph.add_edge(operation.value, END)
    graph.add_conditional_edges("check_deadline", select_operation)
    return graph.compile()
