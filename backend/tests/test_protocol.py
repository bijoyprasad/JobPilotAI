"""Protocol envelope tests (plain asserts via unittest, no new dependency)."""

from __future__ import annotations

import unittest

from backend.protocol import (
    TYPE_DONE,
    TYPE_PARSE_RESUME,
    TYPE_START_AUTOFILL,
    TYPE_TOOL_CALL,
    TYPE_TOOL_RESULT,
    make_done,
    make_message,
    validate_client_message,
    validate_tool_call_message,
)


class ClientMessageTest(unittest.TestCase):
    def test_start_autofill_ok(self) -> None:
        msg = validate_client_message(
            {"type": TYPE_START_AUTOFILL, "request_id": "r1", "resume_id": "res-1"}
        )
        self.assertEqual(msg["resume_id"], "res-1")

    def test_parse_resume_uses_same_validation(self) -> None:
        msg = validate_client_message(
            {"type": TYPE_PARSE_RESUME, "request_id": "r2", "resume_id": "res-2"}
        )
        self.assertEqual(msg["resume_id"], "res-2")
        with self.assertRaises(ValueError):
            validate_client_message({"type": TYPE_PARSE_RESUME, "request_id": "r2"})

    def test_start_autofill_requires_request_id(self) -> None:
        with self.assertRaises(ValueError):
            validate_client_message({"type": TYPE_START_AUTOFILL, "resume_id": "res-1"})

    def test_start_autofill_requires_resume_id(self) -> None:
        with self.assertRaises(ValueError):
            validate_client_message({"type": TYPE_START_AUTOFILL, "request_id": "r1"})

    def test_force_reparse_must_be_boolean(self) -> None:
        validate_client_message(
            {
                "type": TYPE_START_AUTOFILL,
                "request_id": "r1",
                "resume_id": "res-1",
                "force_reparse": True,
            }
        )
        with self.assertRaises(ValueError):
            validate_client_message(
                {
                    "type": TYPE_START_AUTOFILL,
                    "request_id": "r1",
                    "resume_id": "res-1",
                    "force_reparse": "yes",
                }
            )

    def test_tool_result_requires_ids_and_flag(self) -> None:
        validate_client_message({"type": TYPE_TOOL_RESULT, "call_id": "c1", "ok": True})
        with self.assertRaises(ValueError):
            validate_client_message({"type": TYPE_TOOL_RESULT, "call_id": "c1"})
        with self.assertRaises(ValueError):
            validate_client_message({"type": TYPE_TOOL_RESULT, "call_id": "c1", "ok": "yes"})

    def test_rejects_unknown_type(self) -> None:
        with self.assertRaises(ValueError):
            validate_client_message({"type": "delete_everything"})

    def test_rejects_non_object(self) -> None:
        with self.assertRaises(ValueError):
            validate_client_message(["not", "an", "object"])


class ToolCallTest(unittest.TestCase):
    def test_tool_call_ok(self) -> None:
        msg = make_message(TYPE_TOOL_CALL, call_id="c1", name="read_page", arguments={})
        self.assertEqual(validate_tool_call_message(msg)["name"], "read_page")

    def test_tool_call_requires_arguments_object(self) -> None:
        msg = make_message(TYPE_TOOL_CALL, call_id="c1", name="read_page", arguments=[])
        with self.assertRaises(ValueError):
            validate_tool_call_message(msg)

    def test_make_message_rejects_empty_type(self) -> None:
        with self.assertRaises(ValueError):
            make_message(" ")

class DoneMessageTest(unittest.TestCase):
    def test_make_done(self) -> None:
        msg = make_done("r1")
        self.assertEqual(msg, {"type": TYPE_DONE, "request_id": "r1"})

    def test_make_done_requires_request_id(self) -> None:
        with self.assertRaises(ValueError):
            make_done("")


if __name__ == "__main__":
    unittest.main()
