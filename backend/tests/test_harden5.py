import copy
import json
from types import SimpleNamespace
from typing import Any

import pytest
from pydantic import ValidationError

from app.adapters.llm import OpenAILLMAdapter
from app.meals.enrichment import (
    MealEnrichmentResult,
    MealEnrichmentResultWithKidForks,
    _enrichment_user_prompt,
)


def valid_enrichment_payload() -> dict[str, Any]:
    return {
        "title": "Sheet Pan Honey Garlic Salmon",
        "components": [
            {
                "role": "main",
                "name": "Sheet pan honey garlic salmon",
                "prep_style": "from_scratch",
                "instructions": (
                    "1. Heat the oven to 425°F. 2. Roast salmon and vegetables for "
                    "12–15 minutes until the salmon flakes and reaches 145°F."
                ),
                "recipe_url": None,
            },
            {
                "role": "side",
                "name": "Microwave rice",
                "prep_style": "store_bought",
                "instructions": None,
                "recipe_url": None,
            },
        ],
        "ingredients": [
            {
                "display_name": "Salmon fillets",
                "quantity": 1.5,
                "unit": "lb",
                "category": "meat",
                "is_optional": False,
                "for_kid_variation": False,
            }
        ],
    }


def test_enrichment_result_schema_requires_components_and_ingredients() -> None:
    schema = MealEnrichmentResult.model_json_schema()

    assert "components" in schema["required"]
    assert "ingredients" in schema["required"]


def test_enrichment_result_rejects_missing_or_step_less_recipes() -> None:
    valid = valid_enrichment_payload()
    invalid_payloads = []

    missing_components = copy.deepcopy(valid)
    del missing_components["components"]
    invalid_payloads.append(missing_components)

    empty_components = copy.deepcopy(valid)
    empty_components["components"] = []
    invalid_payloads.append(empty_components)

    missing_ingredients = copy.deepcopy(valid)
    del missing_ingredients["ingredients"]
    invalid_payloads.append(missing_ingredients)

    empty_ingredients = copy.deepcopy(valid)
    empty_ingredients["ingredients"] = []
    invalid_payloads.append(empty_ingredients)

    no_main = copy.deepcopy(valid)
    no_main["components"][0]["role"] = "side"
    invalid_payloads.append(no_main)

    for bad_instructions in (None, "", "  \n ", "short"):
        step_less = copy.deepcopy(valid)
        step_less["components"][0]["instructions"] = bad_instructions
        invalid_payloads.append(step_less)

    for payload in invalid_payloads:
        with pytest.raises(ValidationError):
            MealEnrichmentResult.model_validate(payload)


def test_enrichment_result_accepts_store_bought_side_without_steps() -> None:
    result = MealEnrichmentResult.model_validate(valid_enrichment_payload())

    assert result.components[0].role == "main"
    assert result.components[1].prep_style == "store_bought"
    assert result.components[1].instructions is None


def test_kid_fork_enrichment_schema_requires_kid_variation_notes() -> None:
    schema = MealEnrichmentResultWithKidForks.model_json_schema()
    assert "kid_variation_notes" in schema["required"]

    valid = valid_enrichment_payload()
    for bad_value in (None, "", "   "):
        payload = copy.deepcopy(valid)
        payload["kid_variation_notes"] = bad_value
        with pytest.raises(ValidationError):
            MealEnrichmentResultWithKidForks.model_validate(payload)

    payload = copy.deepcopy(valid)
    payload["kid_variation_notes"] = "Reserve a plain portion before adding glaze."
    assert MealEnrichmentResultWithKidForks.model_validate(payload).kid_variation_notes


def test_enrichment_prompt_requires_steps_without_keep_as_is_wording() -> None:
    prompt = _enrichment_user_prompt(
        "Sheet Pan Honey Garlic Salmon",
        "AI-planned meal brief:\nTitle: Sheet Pan Honey Garlic Salmon",
        source_type="ai_discovered",
    )

    assert "keep it as-is" not in prompt
    assert "ALWAYS write full grocery ingredients" in prompt
    assert "role='main' component with explicit oven/stovetop temperatures" in prompt
    assert "standalone protein" in prompt
    assert "REQUIRED: 'components' MUST contain at least one role='main' component" in prompt
    assert "rather than null" in prompt

    casual_prompt = _enrichment_user_prompt("Leftover casserole", None, source_type="text_casual")
    assert "REQUIRED: 'components' MUST contain at least one role='main' component" in casual_prompt


def _completion(content: str) -> SimpleNamespace:
    return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=content))])


class FakeCompletions:
    def __init__(self, outputs: list[str]) -> None:
        self.outputs = outputs
        self.calls: list[dict[str, Any]] = []

    async def create(self, **kwargs: Any) -> SimpleNamespace:
        self.calls.append(kwargs)
        return _completion(self.outputs.pop(0))


async def test_openai_adapter_repairs_empty_components_instead_of_accepting_them() -> None:
    valid = valid_enrichment_payload()
    invalid = copy.deepcopy(valid)
    invalid["components"] = []
    adapter = OpenAILLMAdapter(
        base_url="http://llm.test", api_key="test", model="qwen", timeout=12.5
    )
    completions = FakeCompletions([json.dumps(invalid), json.dumps(valid)])
    adapter._client = SimpleNamespace(chat=SimpleNamespace(completions=completions))

    result = await adapter.complete_json(
        system_prompt="s", user_prompt="u", response_model=MealEnrichmentResult
    )

    assert result.components[0].role == "main"
    assert len(completions.calls) == 2
    first_schema = completions.calls[0]["response_format"]["json_schema"]["schema"]
    assert {"components", "ingredients"}.issubset(first_schema["required"])
    repair_prompt = completions.calls[1]["messages"][1]["content"]
    assert "prior output was invalid" in repair_prompt
    assert '"components": []' in repair_prompt or '"components":[]' in repair_prompt
