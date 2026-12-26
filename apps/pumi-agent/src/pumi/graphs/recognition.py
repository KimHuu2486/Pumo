"""Compile one stateless recognition graph per process. No user content is persisted."""

from enum import StrEnum
from time import time_ns
from typing import NotRequired, TypedDict

from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph


class Operation(StrEnum):
    """Endpoint-selected operations from the internal v1 contract."""

    INTERPRET = "interpret"
    TEXT = "recognizeText"
    RECEIPT = "recognizeReceipt"


class RecognitionState(TypedDict):
    """Per-call metadata only. Never include credentials in graph state."""

    operation: Operation
    deadline_ms: int
    error: NotRequired[str]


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


def unavailable(_state: RecognitionState) -> dict[str, str]:
    """Reject _state until the corresponding provider adapter is implemented.

    Returns: A technical failure that cannot be mistaken for a billable refusal.
    """
    return {"error": "MODEL_UNAVAILABLE"}


def build_graph() -> CompiledStateGraph:
    """Build the three v1 branches without a checkpointer, retries or model calls.

    Returns: A compiled graph reusable across requests.
    """
    graph = StateGraph(RecognitionState)
    graph.add_node("check_deadline", check_deadline)
    graph.add_edge(START, "check_deadline")
    for operation in Operation:
        graph.add_node(operation.value, unavailable)
        graph.add_edge(operation.value, END)
    graph.add_conditional_edges("check_deadline", select_operation)
    return graph.compile()
