"""How far a bin's contents stand above its top face, where a stacked bin would rest."""

from app.models.schemas import BinModel, BinStickOut, PlacedTool, Point
from app.services.stl_generator_manifold import _max_pocket_depth, _point_in_polygon, _resolve_pocket_depth
from app.services.tool_store import ToolStore


def pocket_floor_depth(placed: PlacedTool, bin_data: BinModel, shaped: bool = False) -> float:
    """How deep the tool rests below the top face, on top of any insert.
    `shaped` is whether the library tool has a shape: its pocket then gets no insert."""
    config = bin_data.bin_config
    limit = _max_pocket_depth(config)
    if shaped and placed.shaped_floor and not placed.depth_split:
        return _resolve_pocket_depth(placed.depth_override, config, limit, insert=False)
    depth = _resolve_pocket_depth(placed.depth_override, config, limit)
    if placed.depth_split:
        depth = max(depth, _resolve_pocket_depth(placed.depth_split.depth, config, limit))
    return depth - (config.insert_height if config.insert_enabled else 0)


def _inside(x: float, y: float, outline: list[Point]) -> bool:
    return _point_in_polygon(x, y, [(p.x, p.y) for p in outline])


def bin_stick_out(bin_data: BinModel, user_tools: ToolStore) -> tuple[BinStickOut | None, list[str]]:
    """The part that stands highest above the top face, and the tools whose height is not known."""
    parts: list[BinStickOut] = []
    unknown: list[str] = []
    for placed in bin_data.placed_tools:
        tool = user_tools.get(placed.tool_id)
        if tool is None or tool.height_mm is None:
            unknown.append(placed.name)
            continue
        over = tool.height_mm - pocket_floor_depth(placed, bin_data, tool.shape is not None)
        parts.append(BinStickOut(name=placed.name, mm=round(over, 2)))
    for label in bin_data.text_labels:
        in_pocket = any(
            _inside(label.x, label.y, placed.points)
            # an opening in the outline is an island at the height of the top face
            and not any(_inside(label.x, label.y, ring) for ring in placed.interior_rings)
            for placed in bin_data.placed_tools
        )
        if label.emboss and label.text.strip() and not in_pocket:
            parts.append(BinStickOut(name=label.text.strip(), mm=label.depth, is_label=True))
    return max(parts, key=lambda part: part.mm, default=None), unknown
