"""Purpose: Validate Python source documentation. Input: maintained Python files. Output: diagnostics and exit status."""
import ast
from pathlib import Path
import sys


def check_file(path):
    """Validate a source file and its functions.

    Args:
        path: Python file path.
    Returns:
        List of documentation diagnostics.
    """
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    errors = []
    header = ast.get_docstring(tree) or ""
    if not header.strip():
        errors.append(f"{path}: missing file responsibility header")
    for node in ast.walk(tree):
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        doc = ast.get_docstring(node) or ""
        if not doc or not any(marker in doc for marker in ("Returns:", "Output:")):
            errors.append(f"{path}:{node.lineno}: missing function description/return")
        arguments = node.args.posonlyargs + node.args.args + node.args.kwonlyargs
        for argument in arguments:
            if argument.arg not in ("self", "cls") and argument.arg not in doc:
                errors.append(f"{path}:{node.lineno}: undocumented parameter {argument.arg}")
    return errors


def main():
    """Inspect maintained source files.

    Returns:
        Nonzero status when documentation is missing.
    """
    excluded = {".tools", ".venv", "node_modules", "build", "dist", "references", "prompt", ".work", ".git", "__pycache__"}
    errors = []
    for path in Path(".").rglob("*.py"):
        if excluded.intersection(path.parts):
            continue
        errors.extend(check_file(path))
    for error in errors:
        print(error, file=sys.stderr)
    if not errors:
        print("Python documentation checks passed")
    return int(bool(errors))


if __name__ == "__main__":
    sys.exit(main())
