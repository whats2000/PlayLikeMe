"""local.closest: of the items a node before it read, the one whose number is closest to `target`.

A node answers TRUE with its value, FALSE when it is sure there is none, and UNKNOWN when it cannot
tell. It never guesses: here, one item that could not be read makes the answer UNKNOWN, since that
item might have been the closest."""
from pydantic import BaseModel, Field

from playlikeme.nodes.protocol import Evidence, Kind, Node, NodeSpec, Result, Verdict
from playlikeme.nodes.registry import register


class ClosestParams(BaseModel):
    items: str = Field(pattern=r"^result\.")   # the list, by the name an earlier node gave it: result.rows
    field: str                                 # which field of each item holds its number
    target: float


@register
class Closest(Node):
    spec = NodeSpec(
        id="local.closest",
        version="1.0.0",         # the first number goes up when old parameters no longer fit
        kind=Kind.PERCEPTION,    # CONDITION: yes or no. PERCEPTION: a value. ACTION: does something
        effects=frozenset(),     # what it touches: Effect.READ_SCREEN for ctx.frame, SEND_INPUT for ctx.input
        params=ClosestParams,
    )

    def run(self, ctx, params: ClosestParams) -> Result:
        found = ctx.results.get(params.items.removeprefix("result."))
        if found is None or found.verdict is not Verdict.TRUE:
            return self.answer(Verdict.UNKNOWN, f"{params.items} was not read")
        if not found.value:
            return self.answer(Verdict.FALSE, "there are no items")
        numbers = [self.number(item.fields.get(params.field)) for item in found.value]
        if None in numbers:
            return self.answer(Verdict.UNKNOWN, f"item {numbers.index(None)} was not read")
        best = min(range(len(numbers)), key=lambda i: abs(numbers[i] - params.target))
        item = found.value[best]
        # `position` is where a click on result.<name> lands, `value` what later nodes read
        return Result(Verdict.TRUE, value=item, confidence=item.score, position=item.center(), evidence=[
            Evidence(self.spec.id, item.box, item.score, f"item {best}: {numbers[best]:g}")])

    @staticmethod
    def number(read: Result | None) -> float | None:
        if read is None or read.verdict is not Verdict.TRUE:
            return None
        try:
            return float(read.value)
        except (TypeError, ValueError):
            return None

    def answer(self, verdict: Verdict, why: str) -> Result:
        """An answer without a value. `why` is shown in the panel beside the node."""
        return Result(verdict, evidence=[Evidence(self.spec.id, None, None, why)])
