"""Check internal OpenAPI operations and the same v1 fixtures as the .NET test project."""

import base64
import json
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker

ROOT = Path(__file__).parent / "v1"
SPEC = json.loads((ROOT / "openapi.json").read_text(encoding="utf-8"))
CASES = json.loads((ROOT / "fixtures.json").read_text(encoding="utf-8"))
OPERATIONS = {
    path["post"]["operationId"]: path["post"] for path in SPEC["paths"].values()
}


def resolve(node):
    """Resolve a single local component reference in node.

    Returns: Component object or the original inline object.
    """
    if "$ref" not in node:
        return node
    prefix, components, group, name = node["$ref"].split("/")
    if (prefix, components) != ("#", "components"):
        raise ValueError("Contract references must stay inside components")
    return SPEC["components"][group][name]


def validator(body):
    """Build a strict date-aware validator for the JSON media type in body.

    Returns: A JSON Schema 2020-12 validator.
    """
    schema = resolve(resolve(body)["content"]["application/json"]["schema"])
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema, format_checker=FormatChecker())


class PumiAgentContract(unittest.TestCase):
    """Exercise the versioned wire contract independently of the provider."""

    def test_operations(self):
        """Verify the required transport metadata.

        Returns: None.
        """
        self.assertEqual(
            {path: item["post"]["operationId"] for path, item in SPEC["paths"].items()},
            {
                "/internal/v1/interpret": "interpret",
                "/internal/v1/narrate": "narrate",
                "/internal/v1/agent/step": "agentStep",
                "/internal/v1/recognize/text": "recognizeText",
                "/internal/v1/recognize/receipt": "recognizeReceipt",
            },
        )
        self.assertEqual(SPEC["security"], [{"serviceBearer": []}])
        self.assertEqual(
            SPEC["components"]["securitySchemes"]["serviceBearer"]["scheme"], "bearer"
        )
        for name, operation in OPERATIONS.items():
            self.assertNotIn("security", operation)
            self.assertTrue(operation["requestBody"]["required"])
            headers = [resolve(param) for param in operation["parameters"]]
            self.assertEqual(
                {h["name"] for h in headers if h["required"] and h["in"] == "header"},
                {"traceparent", "X-Pumi-Operation-Id", "X-Pumi-Deadline-Ms"},
            )
            self.assertEqual(
                "422" in operation["responses"], name == "recognizeReceipt"
            )

    def test_examples(self):
        """Validate all requests and normalized results, including binary media samples.

        Returns: None.
        """
        seen = set()
        intents = set()
        for case in CASES["success"]:
            name = case["operation"]
            seen.add(name)
            request = case["request"]
            operation = OPERATIONS[name]
            body = operation["requestBody"]
            with self.subTest(operation=name, request=request):
                if name == "recognizeReceipt":
                    mime = request["mimeType"]
                    schema = body["content"][mime]["schema"]
                    self.assertEqual(schema["format"], "binary")
                    self.assertEqual(schema["x-max-bytes"], 5242880)
                    image = base64.b64decode(request["bytesBase64"], validate=True)
                    signature = {
                        "image/png": b"\x89PNG\r\n\x1a\n",
                        "image/jpeg": b"\xff\xd8\xff",
                    }[mime]
                    self.assertTrue(image.startswith(signature))
                else:
                    validator(body).validate(request)
                validator(operation["responses"]["200"]).validate(case["response"])
                if name == "interpret":
                    intents.add(case["response"]["intent"])
        self.assertEqual(seen, set(OPERATIONS))
        self.assertEqual(
            intents,
            {"balance", "cashflow", "compare", "budget", "transaction", "clarify"},
        )

    def test_errors(self):
        """Ensure only typed OCR refusals match the billable error schema.

        Returns: None.
        """
        expected = {
            (status, code)
            for status, body in OPERATIONS["recognizeReceipt"]["responses"].items()
            if status != "200"
            for code in validator(body).schema["properties"]["code"]["enum"]
        }
        self.assertEqual(
            {(str(c["status"]), c["response"]["code"]) for c in CASES["errors"]},
            expected,
        )
        for case in CASES["errors"]:
            responses = OPERATIONS[case["operation"]]["responses"]
            validator(responses[str(case["status"])]).validate(case["response"])
            for operation in OPERATIONS.values():
                shared = operation["responses"].get(str(case["status"]))
                if shared:
                    validator(shared).validate(case["response"])
        refusal = validator(OPERATIONS["recognizeReceipt"]["responses"]["422"])
        for invalid in (
            {"detail": []},
            {"code": "INVALID_REQUEST"},
            {"code": "UNREADABLE_RECEIPT", "detail": []},
        ):
            self.assertFalse(refusal.is_valid(invalid))

    def test_invalid_inputs_and_results(self):
        """Reject private fields, null omissions, invalid dates and coerced money.

        Returns: None.
        """
        operation = OPERATIONS["interpret"]
        request = validator(operation["requestBody"])
        result = validator(operation["responses"]["200"])
        example = next(c for c in CASES["success"] if c["operation"] == "interpret")
        for change in (
            {"userId": "other"},
            {"balanceVnd": 1},
            {"text": " "},
            {"text": "a" * 501},
            {"text": "x\0x"},
            {"today": "2026-02-29"},
        ):
            self.assertFalse(request.is_valid(example["request"] | change), change)
        response = example["response"]
        missing = response.copy()
        del missing["firstTo"]
        self.assertFalse(result.is_valid(missing))
        for amount in (0, -1, 1.5, True, "50000", 10**15 + 1):
            self.assertFalse(result.is_valid(response | {"amountVnd": amount}), amount)
        for amount in (None, 1, 10**15):
            result.validate(response | {"amountVnd": amount})
        for change in (
            {"isExpense": 1},
            {"intent": "write"},
            {"note": "x" * 201},
            {"firstTo": "21/12/2026"},
            {"goalId": "private"},
        ):
            self.assertFalse(result.is_valid(response | change), change)
