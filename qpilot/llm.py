"""Optional Claude fallback for pages where SOC 2 is named but the report type is unclear.

Only candidate sentences are sent (not whole pages), so each call is small.
The model must return a quote that appears verbatim in the page text; otherwise
the answer is discarded. Token usage is logged so cost is measured, not guessed.
Requires ANTHROPIC_API_KEY and `pip install anthropic`. Off by default.
"""
from __future__ import annotations

import json
import os

PROMPT = """You verify vendor security claims. Below are sentences from {company}'s own website.
Decide whether {company} itself states that it HAS a completed SOC 2 Type II (Type 2) report.
Audits "in progress" do not count. Claims about a hosting provider do not count.
Reply with JSON only: {{"status": "CONFIRMED_TYPE_II" | "NOT_CONFIRMED", "quote": "<exact sentence copied from the input, or empty>"}}

Sentences:
{sentences}"""


class ClaudeVerifier:
    def __init__(self, model: str, price_in: float, price_out: float):
        import anthropic  # imported lazily so the default path has no dependency

        self.client = anthropic.Anthropic(api_key=os.environ["ANTHROPIC_API_KEY"])
        self.model, self.price_in, self.price_out = model, price_in, price_out
        self.calls = self.tokens_in = self.tokens_out = 0

    def verify(self, company: str, candidate_sentences: list[str], page_text: str) -> tuple[str, str]:
        msg = self.client.messages.create(
            model=self.model,
            max_tokens=300,
            messages=[{"role": "user", "content": PROMPT.format(
                company=company, sentences="\n".join(f"- {s}" for s in candidate_sentences[:15]))}],
        )
        self.calls += 1
        self.tokens_in += msg.usage.input_tokens
        self.tokens_out += msg.usage.output_tokens
        try:
            data = json.loads(msg.content[0].text)
        except (json.JSONDecodeError, IndexError, AttributeError):
            return "NOT_CONFIRMED", ""
        quote = (data.get("quote") or "").strip()
        if data.get("status") == "CONFIRMED_TYPE_II" and quote and quote in " ".join(page_text.split()):
            return "CONFIRMED_TYPE_II_LLM", quote
        return "NOT_CONFIRMED", ""

    @property
    def cost_usd(self) -> float:
        return self.tokens_in / 1e6 * self.price_in + self.tokens_out / 1e6 * self.price_out
