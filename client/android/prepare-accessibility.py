# Copyright (c) 2026 xiayu
# Contact: 126240622+xiayu1987@users.noreply.github.com
# SPDX-License-Identifier: MIT
"""Generate native request field tables from the shared accessibility contract."""
import json
import pathlib
import sys


def generate(source, risk_levels, interaction_limits, destination):
    timing = json.loads(pathlib.Path(interaction_limits).read_text(encoding="utf-8"))
    contract = json.loads(pathlib.Path(source).read_text(encoding="utf-8"))
    contract["riskLevels"] = json.loads(pathlib.Path(risk_levels).read_text(encoding="utf-8")).values()
    operations = contract["operations"]
    categories = {operation: category for category, names in contract["categories"].items()
                  for operation in names}
    count = sum(map(len, contract["categories"].values()))
    if set(categories) != set(operations) or count != len(operations):
        raise ValueError("Each operation must belong to exactly one capability category")
    lines = ["// Generated from android-accessibility-contract.json; do not edit.",
             "package dev.noobot.mobile", "internal object AccessibilityContract {"]
    for kind in ("required", "optional"):
        lines.append(f"    val {kind}: Map<String, Set<String>> = mapOf(")
        for name, spec in operations.items():
            fields = ", ".join(json.dumps(field) for field in spec[kind])
            lines.append(f'        "{name}" to setOf({fields}),')
        lines.append("    )")
    lines.append("    val categories: Map<String, String> = mapOf(")
    for operation, category in categories.items():
        lines.append(f'        "{operation}" to "{category}",')
    lines.append("    )")
    types = ", ".join(str(value) for value in contract["eventTypes"].values())
    lines.append(f"    val eventTypes = setOf({types})")
    for kind, numeric_type, suffix in (("integerRanges", "LongRange", "L"),
                                       ("numberRanges", "ClosedFloatingPointRange<Double>", ".0")):
        lines.append(f"    val {kind}: Map<String, {numeric_type}> = mapOf(")
        for name, (minimum, maximum) in contract[kind].items():
            lines.append(f'        "{name}" to {minimum}{suffix}..{maximum}{suffix},')
        lines.append("    )")
    for name in ("longFields", "directions", "granularities", "riskLevels", "presentationFields"):
        values = ", ".join(json.dumps(value) for value in contract[name])
        lines.append(f"    val {name} = setOf({values})")
    for name in ("snapshotPattern", "policyVersion", "taskScopePattern", "packageNamePattern",
                 "presentationOperation", "foregroundTarget"):
        lines.append(f"    const val {name} = {json.dumps(contract[name])}")
    for name, value in contract["limits"].items():
        lines.append(f"    const val {name} = {value}")
    for name in ("accessibilityExecutionLeaseMs", "userInteractionTimeoutMs"):
        if type(timing[name]) is not int or timing[name] <= 0:
            raise ValueError(f"Invalid time limit: {name}")
        lines.append(f"    const val {name} = {timing[name]}L")
    lines.append("}")
    target = pathlib.Path(destination) / "dev/noobot/mobile/AccessibilityContract.kt"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text("\n".join(lines) + "\n", encoding="utf-8")


if __name__ == "__main__":
    generate(*sys.argv[1:])
