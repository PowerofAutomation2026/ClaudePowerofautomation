#!/usr/bin/env python3
"""Generates the README illustrations (hero + three mock screens) as static SVG, light and dark.
Usage: gen_svgs.py <out_dir> [--debug]   (--debug keeps data-r = right-edge limit for the overflow check)"""
import sys
from xml.sax.saxutils import escape

SANS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif"
MONO = "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace"

PAL = {
    "light": dict(bg="#FFFFFF", chrome="#EEF1EC", border="#B9C2BC", ink="#14201E", muted="#44524F", accent="#0B6B5E",
                  on_accent="#FFFFFF", card="#F5F7F3", ok="#11613A", link="#0A56A6", field="#FFFFFF", soft="#DDE6E1",
                  hero="#F3F1E9", hero2="#E7EFE9", amber="#8A4B08", grid="#C9D3CC"),
    "dark": dict(bg="#0F1715", chrome="#18221F", border="#3A4A46", ink="#E8F0EE", muted="#A9B9B5", accent="#53D3B8",
                 on_accent="#04211B", card="#16201D", ok="#72E08F", link="#86BCFF", field="#0B1210", soft="#22302C",
                 hero="#0C1513", hero2="#12211D", amber="#F2B25C", grid="#22312D"),
}


def lum(h):
    v = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    v = [c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4 for c in v]
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]


def contrast(a, b):
    la, lb = sorted((lum(a), lum(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


class Svg:
    def __init__(self, w, h, title, desc, theme, debug=False, adaptive=False):
        self.w, self.h, self.theme, self.debug, self.adaptive = w, h, theme, debug, adaptive
        self.p = PAL[theme]
        self.title, self.desc = title, desc
        self.out = []
        self.used = set()
        self.pairs = []

    def fill(self, key):
        if key == "none":
            return 'fill="none"'
        if self.adaptive:
            self.used.add(("f", key))
            return f'class="f-{key}"'
        return f'fill="{self.p[key]}"'

    def paint(self, fill, stroke=None, sw=1):
        if self.adaptive:
            cls = []
            if fill != "none":
                cls.append(f"f-{fill}"); self.used.add(("f", fill))
            if stroke:
                cls.append(f"s-{stroke}"); self.used.add(("s", stroke))
            s = f'class="{" ".join(cls)}"'
            if fill == "none":
                s += ' fill="none"'
            if stroke:
                s += f' stroke-width="{sw}"'
            return s
        s = 'fill="none"' if fill == "none" else f'fill="{self.p[fill]}"'
        if stroke:
            s += f' stroke="{self.p[stroke]}" stroke-width="{sw}"'
        return s

    def rect(self, x, y, w, h, fill, stroke=None, r=0, sw=1, extra=""):
        self.out.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" {self.paint(fill, stroke, sw)}{extra}/>')

    def path(self, d, fill="none", stroke=None, sw=1, extra=""):
        self.out.append(f'<path d="{d}" {self.paint(fill, stroke, sw)}{extra}/>')

    def circle(self, cx, cy, r, fill, stroke=None, sw=1):
        self.out.append(f'<circle cx="{cx}" cy="{cy}" r="{r}" {self.paint(fill, stroke, sw)}/>')

    def line(self, x1, y1, x2, y2, stroke, sw=1, extra=""):
        self.out.append(f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" {self.paint("none", stroke, sw)}{extra}/>')

    def text(self, x, y, s, size=15, color="ink", weight=400, mono=False, anchor="start", r=None, on="bg",
             underline=False, spacing=None, spans=None):
        """r = right-edge limit (left-edge limit for anchor=end) used by the overflow check; on = background key."""
        self.pairs.append((color, on, size, weight))
        a = f' text-anchor="{anchor}"' if anchor != "start" else ""
        fam = MONO if mono else SANS
        dbg = f' data-r="{r}"' if (self.debug and r is not None) else ""
        dec = ' text-decoration="underline"' if underline else ""
        sp = f' letter-spacing="{spacing}"' if spacing else ""
        if spans:
            body = "".join(f'<tspan font-weight="{w}">{escape(t)}</tspan>' for t, w in spans)
        else:
            body = escape(s)
        self.out.append(f'<text x="{x}" y="{y}" font-family="{fam}" font-size="{size}" font-weight="{weight}" '
                        f'{self.fill(color)}{a}{dec}{sp}{dbg} xml:space="preserve">{body}</text>')

    def render(self):
        for fg, bg, size, weight in self.pairs:
            for th in (("light", "dark") if self.adaptive else (self.theme,)):
                c = contrast(PAL[th][fg], PAL[th][bg])
                assert c >= 4.5, f"contrast {fg} on {bg} ({th}) = {c:.2f}"
        style = ""
        if self.adaptive:
            def rules(th):
                return "".join((f".f-{k}{{fill:{PAL[th][k]}}}" if kind == "f" else f".s-{k}{{stroke:{PAL[th][k]}}}")
                               for kind, k in sorted(self.used))
            style = f'<style>{rules("light")}@media (prefers-color-scheme: dark){{{rules("dark")}}}</style>'
        head = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {self.w} {self.h}" width="{self.w}" height="{self.h}" '
                f'role="img" aria-labelledby="title desc">'
                f'<title id="title">{escape(self.title)}</title><desc id="desc">{escape(self.desc)}</desc>{style}')
        return head + "\n" + "\n".join(self.out) + "\n</svg>\n"


# ---------------------------------------------------------------------------------------------------- hero
def hero(theme, debug, adaptive=False):
    W, H = 1200, 470
    s = Svg(W, H, "Azure Terraform MCP",
            "Banner. Azure Terraform MCP: ask in Copilot Studio, approve with one click, apply to Azure with Terraform. "
            "Three steps in a row: 1 Ask, in Copilot Studio. 2 Approve, with one click. 3 Apply, to Azure with Terraform. "
            "Footer line: the agent plans, a person approves, a separate identity applies.", theme, debug, adaptive)
    s.rect(0, 0, W, H, "hero", r=28)
    # quiet blueprint grid on the right, decorative
    for i in range(7):
        x = 868 + i * 48
        s.line(x, 30, x, 114, "grid", 1)
    for j in range(3):
        y = 40 + j * 32
        s.line(852, y, 1172, y, "grid", 1)
    # plan marks on the grid: resources, + create, ~ change (decorative)
    s.rect(888, 46, 52, 36, "none", "accent", r=7, sw=3)
    s.rect(926, 66, 52, 36, "none", "muted", r=7, sw=3)
    s.path("M1022 72h32M1038 56v32", stroke="accent", sw=6, extra=' stroke-linecap="round"')
    s.path("M1088 78q12 -15 24 0t24 0", stroke="amber", sw=6, extra=' stroke-linecap="round"')

    s.text(56, 84, "MCP SERVER FOR COPILOT STUDIO AGENTS", 20, "accent", 700, mono=True, r=700, on="hero", spacing="1.5")
    s.text(52, 176, "Azure Terraform MCP", 84, "ink", 800, r=1150, on="hero", spacing="-1.5")

    cards = [(48, 310, "1", "Ask", "in Copilot Studio"), (394, 334, "2", "Approve", "with one click"),
             (764, 388, "3", "Apply", "to Azure with Terraform")]
    y0, ch = 228, 150
    for i, (x, w, n, word, sub) in enumerate(cards):
        s.rect(x, y0, w, ch, "hero2", "border", r=18, sw=2)
        s.circle(x + 44, y0 + 50, 22, "accent")
        s.text(x + 44, y0 + 59, n, 26, "on_accent", 800, anchor="middle", on="accent")
        s.text(x + 80, y0 + 65, word, 46, "ink", 800, r=x + w - 16, on="hero2")
        s.text(x + 24, y0 + 118, sub, 26, "muted", 500, r=x + w - 16, on="hero2")
        if i < 2:
            ax = x + w + 6
            ay = y0 + ch / 2
            s.path(f"M{ax} {ay}h22M{ax + 13} {ay - 9}l9 9l-9 9", stroke="accent", sw=4,
                   extra=' stroke-linecap="round" stroke-linejoin="round"')
    s.text(56, 428, "The agent plans. A person approves. A separate identity applies.", 24, "ink", 500, r=1150, on="hero")
    return s.render()


# ---------------------------------------------------------------------------------------------------- frames
def frame(s, W, H, bar_h, label):
    s.rect(0.5, 0.5, W - 1, H - 1, "bg", "border", r=14)
    s.path(f"M1 {bar_h}V15a14 14 0 0 1 14 -14H{W - 15}a14 14 0 0 1 14 14V{bar_h}Z", fill="chrome")
    s.line(1, bar_h, W - 1, bar_h, "border")
    for i in range(3):
        s.circle(24 + i * 18, bar_h / 2, 5, "none", "muted", 1.5)
    s.text(84, bar_h / 2 + 5, label, 15, "ink", 600, r=W - 20, on="chrome")


def chat(theme, debug):
    W, H = 720, 838
    s = Svg(W, H, "Copilot Studio test chat (illustration): planning a network security group",
            "Illustration of a chat. The user asks: Create a network security group called web-nsg in dev. Allow HTTPS (443) "
            "from the internet. The agent calls the plan tool and answers with a plan card: Deploy 'web-nsg' "
            "(network-security-group) in dev: 2 to create. Create network security group 'nsg-web-nsg' in eastus2. Create "
            "firewall rule 'allow-https'. Risk: LOW, only new resources are created; nothing existing is touched. Cost: no "
            "fixed monthly charge. Policy: policy check passed. The user says: Looks good, request approval. The agent "
            "calls request_approval and answers: Approval never happens in chat. Open the approval page, sign in again "
            "and approve it there, followed by the approval link. Tell me when you have approved and I will apply it.",
            theme, debug)
    frame(s, W, H, 46, "Copilot Studio test chat (illustration)")
    y = 74
    # user 1
    s.text(696, y, "You", 13, "muted", 600, anchor="end", r=600)
    s.rect(296, y + 10, 400, 92, "accent", r=14)
    for i, t in enumerate(["Create a network security group called", "web-nsg in dev. Allow HTTPS (443) from", "the internet."]):
        s.text(314, y + 38 + i * 24, t, 16, "on_accent", 500, r=684, on="accent")
    y += 126
    # agent 1
    s.text(24, y, "Agent", 13, "muted", 600, r=80)
    s.rect(74, y - 15, 142, 22, "soft", r=11)
    s.text(86, y, "tool call: plan", 12.5, "ink", 500, mono=True, r=208, on="soft")
    cy = y + 12
    s.rect(24, cy, 600, 276, "card", "border", r=14)
    s.text(42, cy + 30, "Deploy 'web-nsg' (network-security-group)", 16, "ink", 700, r=612, on="card")
    s.text(42, cy + 52, "in dev: 2 to create.", 16, "ink", 700, r=612, on="card")
    for i, t in enumerate(["Create network security group 'nsg-web-nsg' in eastus2", "Create firewall rule 'allow-https'"]):
        yy = cy + 84 + i * 26
        s.path(f"M44 {yy - 5}h10M49 {yy - 10}v10", stroke="ok", sw=2.2, extra=' stroke-linecap="round"')
        s.text(64, yy, t, 15, "ink", 400, r=612, on="card")
    s.line(42, cy + 128, 606, cy + 128, "border")
    rows = [("RISK", [("LOW", 700), (" - Only new resources are created;", 400)], "nothing existing is touched."),
            ("COST", [("No fixed monthly charge.", 400)], None), ("POLICY", [("Policy check passed.", 400)], None)]
    yy = cy + 156
    for label, spans, second in rows:
        s.text(42, yy, label, 12.5, "muted", 700, mono=True, r=110, on="card", spacing="0.6")
        s.text(120, yy, "", 15, "ink", 400, r=612, on="card", spans=spans)
        if second:
            yy += 22
            s.text(120, yy, second, 15, "ink", 400, r=612, on="card")
        yy += 32
    y = cy + 276 + 34
    # user 2
    s.text(696, y, "You", 13, "muted", 600, anchor="end", r=600)
    s.rect(416, y + 10, 280, 44, "accent", r=14)
    s.text(434, y + 38, "Looks good. Request approval.", 16, "on_accent", 500, r=684, on="accent")
    y += 78
    # agent 2
    s.text(24, y, "Agent", 13, "muted", 600, r=80)
    s.rect(74, y - 15, 222, 22, "soft", r=11)
    s.text(86, y, "tool call: request_approval", 12.5, "ink", 500, mono=True, r=290, on="soft")
    cy = y + 12
    s.rect(24, cy, 600, 138, "card", "border", r=14)
    s.text(42, cy + 30, "Approval never happens in chat. Open the approval", 15, "ink", 400, r=612, on="card")
    s.text(42, cy + 52, "page, sign in again and approve it there:", 15, "ink", 400, r=612, on="card")
    s.text(42, cy + 82, "https://ca-aztfmcp-approval…/?plan=3f9c2a7d41be", 14, "link", 500, mono=True, r=612, on="card", underline=True)
    s.text(42, cy + 114, "Tell me when you have approved and I will apply it.", 15, "ink", 400, r=612, on="card")
    # composer
    s.rect(24, H - 62, W - 48, 40, "field", "border", r=20)
    s.text(44, H - 37, "Type your message", 14, "muted", 400, r=400, on="field")
    return s.render()


def approval(theme, debug):
    W, H = 720, 640
    s = Svg(W, H, "Approval page (illustration): Approve infrastructure change",
            "Illustration of the approval page in a browser, address https://ca-aztfmcp-approval…/?plan=3f9c2a7d41be. "
            "Heading: Approve infrastructure change. You are deciding with your own, freshly signed-in account. This page "
            "is the only place a plan can be approved; the chat agent cannot approve anything. Read the change below "
            "before you decide. Card: Deploy 'web-nsg' (network-security-group) in dev: 2 to create. Requested by "
            "dana@example.com: HTTPS for the web tier. Risk: LOW - Only new resources are created; nothing existing is "
            "touched. Changes: Create network security group 'nsg-web-nsg' in eastus2; Create firewall rule "
            "'allow-https'. No fixed monthly charge. Plan 3f9c2a7d41be, status pending, signed in as dana@example.com. "
            "An optional comment box and two buttons: Approve exactly this, and Reject.", theme, debug)
    frame(s, W, H, 46, "Approval page (illustration)")
    s.rect(300, 11, 396, 25, "field", "border", r=12.5)
    s.text(314, 28, "https://ca-aztfmcp-approval…/?plan=3f9c2a7d41be", 11.5, "muted", 400, mono=True, r=688, on="field")
    s.text(28, 94, "Approve infrastructure change", 27, "ink", 700, r=692)
    intro = [[("You are deciding with ", 400), ("your own, freshly signed-in account", 700), (". This page is", 400)],
             [("the only place a plan can be approved; the chat agent cannot approve anything.", 400)],
             [("Read the change below before you decide.", 400)]]
    for i, sp in enumerate(intro):
        s.text(28, 126 + i * 21, "", 14, "ink", 400, r=692, spans=sp)
    cy = 190
    s.rect(28, cy, 664, 424, "card", "border", r=10)
    s.text(46, cy + 34, "Deploy 'web-nsg' (network-security-group) in dev:", 19, "ink", 700, r=676, on="card")
    s.text(46, cy + 59, "2 to create.", 19, "ink", 700, r=676, on="card")
    s.text(46, cy + 92, "", 14, "ink", 400, r=676, on="card",
           spans=[("Requested by ", 400), ("dana@example.com", 700), (": HTTPS for the web tier", 400)])
    s.text(46, cy + 122, "", 14, "ink", 400, r=676, on="card",
           spans=[("Risk: ", 400), ("LOW", 700), (" - Only new resources are created; nothing existing is touched.", 400)])
    for i, t in enumerate(["Create network security group 'nsg-web-nsg' in eastus2", "Create firewall rule 'allow-https'"]):
        yy = cy + 154 + i * 24
        s.circle(60, yy - 5, 2.6, "ink")
        s.text(74, yy, t, 14, "ink", 400, r=676, on="card")
    s.text(46, cy + 212, "No fixed monthly charge.", 14, "ink", 400, r=676, on="card")
    s.text(46, cy + 242, "Plan 3f9c2a7d41be, expires 2026-12-09T10:42:00Z. Status: pending.", 14, "ink", 400, r=676, on="card")
    s.text(46, cy + 263, "Signed in as dana@example.com.", 14, "ink", 400, r=676, on="card")
    s.rect(46, cy + 282, 628, 60, "field", "border", r=4)
    s.text(58, cy + 306, "Comment (optional)", 14, "muted", 400, r=660, on="field")
    s.rect(46, cy + 362, 216, 44, "accent", r=8)
    s.text(154, cy + 390, "Approve exactly this", 16, "on_accent", 700, anchor="middle", r=250, on="accent")
    s.rect(276, cy + 362, 104, 44, "field", "ink", r=8, sw=1.5)
    s.text(328, cy + 390, "Reject", 16, "ink", 600, anchor="middle", r=372, on="field")
    return s.render()


def install(theme, debug):
    W = 720
    lines = [
        ("cmd", r"C:\azure-terraform-mcp> Install.cmd"), ("gap", ""),
        ("step", "[1/8] Prerequisites"), ("ok", "   Azure CLI: found"), ("ok", "   Power Platform CLI: found"),
        ("step", "[2/8] Sign-in"),
        ("step", "[3/8] Preflight checks"),
        ("pass", "Subscription role - Owner"),
        ("pass", "Entra: create app registrations - allowed for all users"),
        ("pass", "Entra: create security groups"),
        ("pass", "Container Apps available in region - eastus2"),
        ("pass", "Storage account name - staztfmcp1a2b3c is available"),
        ("dim", "   ..."),
        ("txt", "   => 12 passed, 0 warnings, 0 failed"),
        ("step", "[4/8] Entra groups"), ("ok", "   created group 'Azure Terraform MCP Requesters'"),
        ("step", "[5/8] Azure deployment"),
        ("step", "[6/8] Power Platform"),
        ("step", "[7/8] Smoke test"), ("ok", "   Anonymous checks passed (authenticated checks skipped)."),
        ("step", "[8/8] Summary"), ("gap", ""),
        ("done", "INSTALLED"),
        ("txt", "   MCP endpoint  : https://ca-aztfmcp…azurecontainerapps.io/mcp"),
        ("txt", "   Approval page : https://ca-aztfmcp-approval…azurecontainerapps.io"),
        ("txt", "   Smoke test    : PASS"),
        ("link", "   Next          : out/agent-setup.md (finish the agent)"),
    ]
    lh, top, fs = 21, 46, 13.5
    H = top + 26 + sum(lh if k != "gap" else 10 for k, _ in lines) + 14
    s = Svg(W, H, "Terminal (illustration): Install.cmd runs its eight steps",
            "Illustration of a terminal running Install.cmd. Steps: 1 of 8 Prerequisites (Azure CLI found, Power Platform "
            "CLI found), 2 of 8 Sign-in, 3 of 8 Preflight checks with PASS lines for Subscription role - Owner; Entra: "
            "create app registrations; Entra: create security groups; Container Apps available in region - eastus2; "
            "Storage account name is available; 12 passed, 0 warnings, 0 failed. 4 of 8 Entra groups, 5 of 8 Azure "
            "deployment, 6 of 8 Power Platform, 7 of 8 Smoke test (anonymous checks passed), 8 of 8 Summary. Final block: "
            "INSTALLED, with the MCP endpoint URL, the approval page URL, Smoke test: PASS, and Next: out/agent-setup.md.",
            theme, debug)
    frame(s, W, H, top, "Terminal (illustration)")
    y = top + 30
    cw = fs * 0.61
    for kind, t in lines:
        if kind == "gap":
            y += 10
            continue
        if kind in ("step", "done"):
            w = (len(t) + 2) * cw + 4
            s.rect(22, y - 15, round(w, 1), 20, "accent", r=3)
            s.text(22 + cw, y, t, fs, "on_accent", 700, mono=True, r=22 + w, on="accent")
        elif kind == "pass":
            s.text(22, y, "", fs, "ink", 400, mono=True, r=700, spans=[("   PASS", 700), ("  " + t, 400)])
            s.out[-1] = s.out[-1].replace('<tspan font-weight="700">', f'<tspan font-weight="700" fill="{s.p["ok"]}">')
            s.pairs.append(("ok", "bg", fs, 700))
        else:
            col = {"cmd": "ink", "ok": "ok", "dim": "muted", "txt": "ink", "link": "link"}[kind]
            s.text(22, y, t, fs, col, 700 if kind == "cmd" else 400, mono=True, r=700)
        y += lh
    return s.render()


if __name__ == "__main__":
    out = sys.argv[1]
    debug = "--debug" in sys.argv
    for name, fn in (("hero", hero), ("chat-plan", chat), ("approval-page", approval), ("install", install)):
        for theme in ("light", "dark"):
            open(f"{out}/{name}-{theme}.svg", "w", encoding="utf-8").write(fn(theme, debug))
    open(f"{out}/hero.svg", "w", encoding="utf-8").write(hero("light", debug, adaptive=True))
