"""Front-end guards that are cheap enough to run on every push.

Two of the hard rules are properties of the shipped UI rather than of the
engine, so they get asserted here: the vocabulary ban (R6) and the permanent
disclaimer (R5/R6). The neumorphic palette is checked against WCAG AA, because
low contrast is exactly how this visual style usually fails.
"""

import re
from pathlib import Path

import pytest

STATIC = Path(__file__).resolve().parent.parent / "static"

UI_SOURCES = sorted(
    p
    for p in STATIC.rglob("*")
    if p.suffix in {".html", ".js", ".css", ".json"} and p.is_file()
)

# R6 — words the interface must never use.
BANNED = ["legal advice", "compliant", "lawful", "we recommend"]

# The rewrite guard has to name the words it rejects. That denylist is the one
# place the strings may appear, and the test below proves it stays complete.
DENYLIST_DECLARATION = re.compile(r"^const ADVISORY = .*$", re.M)


@pytest.mark.parametrize("path", UI_SOURCES, ids=lambda p: str(p.name))
def test_banned_vocabulary(path):
    text = DENYLIST_DECLARATION.sub("", path.read_text(encoding="utf-8")).lower()
    for phrase in BANNED:
        assert phrase not in text, f"{path.name} uses the banned phrase {phrase!r}"


def test_the_rewrite_guard_rejects_every_banned_word():
    """The exemption above is only safe while the denylist actually covers them."""
    denylist = DENYLIST_DECLARATION.search(
        (STATIC / "js" / "llm.js").read_text(encoding="utf-8")
    )
    assert denylist, "the advisory denylist has been renamed or removed"

    line = denylist.group(0).lower()
    for word in ("recommend", "legal", "lawful", "compliant", "advise", "should"):
        assert word in line, f"the rewrite guard no longer rejects {word!r}"


def test_disclaimer_is_permanent():
    html = (STATIC / "index.html").read_text(encoding="utf-8")
    assert "disclaimer" in html
    assert "a human reviewer makes the final decision" in html
    # Nothing may dismiss or hide it. (aria-hidden on the decorative icon is
    # fine; a bare `hidden` attribute on the strip itself is not.)
    disclaimer = re.search(r'<p class="disclaimer.*?</p>', html, re.S).group(0)
    assert not re.search(r"(?<!aria-)\bhidden\b", disclaimer)

    # No control anywhere may target it, and no script may remove it.
    assert not re.search(r"<button[^>]*disclaimer", html, re.I)
    for path in UI_SOURCES:
        if path.suffix != ".js":
            continue
        assert "disclaimer" not in path.read_text(encoding="utf-8")


def test_every_screen_that_shows_a_risk_level_shows_the_review_state():
    """R5: a risk level never renders without 'Human Review: Required'.

    Two screens display a risk level — the verdict card and the all-category
    summary — so both must carry the review state.
    """
    review = (STATIC / "js" / "ui" / "review.js").read_text(encoding="utf-8")

    assert "Human review: REQUIRED" in review, "the verdict path lost its review state"

    summary = review[review.index("export function renderSummary") :]
    assert "Human review: REQUIRED" in summary, (
        "the all-category summary shows risk levels with no review state"
    )
    assert "reviewStateFor" in summary

    # And the summary is actually given the store's state by the caller.
    main = (STATIC / "js" / "main.js").read_text(encoding="utf-8")
    assert "reviewStateFor" in main


def test_no_network_calls_outside_the_same_origin():
    """R7: the default path reaches nothing but its own origin."""
    for path in UI_SOURCES:
        if path.suffix not in {".js", ".html", ".css"}:
            continue
        text = path.read_text(encoding="utf-8")
        for match in re.findall(r"https?://[^\s\"')]+", text):
            assert match.startswith("http://www.w3.org"), (
                f"{path.name} references an external origin: {match}"
            )


# --- Contrast ---------------------------------------------------------------


def parse_tokens() -> dict[str, str]:
    css = (STATIC / "css" / "tokens.css").read_text(encoding="utf-8")
    return dict(re.findall(r"--([\w-]+):\s*(#[0-9a-fA-F]{6});", css))


def relative_luminance(hex_colour: str) -> float:
    r, g, b = (int(hex_colour[i : i + 2], 16) / 255 for i in (1, 3, 5))
    channels = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in (r, g, b)]
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]


def contrast(fg: str, bg: str) -> float:
    a, b = relative_luminance(fg), relative_luminance(bg)
    lighter, darker = max(a, b), min(a, b)
    return (lighter + 0.05) / (darker + 0.05)


TEXT_TOKENS = ["ink", "ink-muted", "risk-low", "risk-medium", "risk-high", "risk-nei"]


@pytest.mark.parametrize("token", TEXT_TOKENS)
def test_text_colour_meets_wcag_aa(token):
    tokens = parse_tokens()
    ratio = contrast(tokens[token], tokens["surface"])
    assert ratio >= 4.5, f"--{token} is {ratio:.2f}:1 on --surface, below AA"


def test_risk_is_never_signalled_by_colour_alone():
    """Every risk level carries a glyph and an uppercase word as well."""
    verdict = (STATIC / "js" / "ui" / "verdict.js").read_text(encoding="utf-8")
    for level in ("LOW", "MEDIUM", "HIGH", "NOT_ENOUGH_INFORMATION"):
        assert re.search(rf"{level}:\s*\"", verdict), f"{level} has no glyph mapping"
    assert "toUpperCase()" in verdict


def test_reduced_motion_is_honoured():
    css = (STATIC / "css" / "neumorph.css").read_text(encoding="utf-8")
    assert "prefers-reduced-motion" in css


def test_quoted_material_uses_the_serif_face():
    """The type distinction is the safety thesis: serif quotes, sans machine."""
    app_css = (STATIC / "css" / "app.css").read_text(encoding="utf-8")
    assert "font-family: var(--font-quoted)" in app_css
    assert re.search(r"\.quoted\s*\{", app_css)

    evidence = (STATIC / "js" / "ui" / "evidence.js").read_text(encoding="utf-8")
    assert 'class: "quoted"' in evidence
