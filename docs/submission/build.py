"""Builds the two submission PDFs from Markdown (pandoc → HTML → Chrome print with page numbers)."""
import re, subprocess, pathlib, datetime, asyncio
ROOT = pathlib.Path(__file__).resolve().parents[2]
HERE = pathlib.Path(__file__).parent

def section(path, title, drop_title=True):
    t = (ROOT / path).read_text()
    if drop_title: t = re.sub(r"^# .*\n", "", t, count=1)
    t = re.sub(r"^(#{1,5}) ", lambda m: "#" + m.group(1) + " ", t, flags=re.M)
    t = re.sub(r"\]\((docs/[^)]+)\)", lambda m: f"]({ROOT / m.group(1)})", t)
    t = re.sub(r"\]\(\.\./(diagrams|screenshots)/", lambda m: f"]({ROOT}/docs/{m.group(1)}/", t)
    return f"\n\n# {title}\n\n{t}\n"

def img(name, caption):
    return f"\n\n![{caption}]({ROOT}/docs/{name})\n\n"

def shots(items):
    return "".join(img(f"screenshots/{f}.png", c) for f, c in items)

DOC1 = [
    (HERE / "_intro1.md").read_text(),
    "\n\n# System architecture\n" + img("diagrams/architecture.png", "Figure 1 — System architecture"),
    (HERE / "_extra1.md").read_text(),
    section("ARCHITECTURE.md", "Service boundaries, ledger, production & MRP design"),
    "\n\n# Production workflow diagram\n" + img("diagrams/workorder-states.png", "Figure 2 — Work-order state machine (enforced in the API)"),
    section("DATABASE_DESIGN.md", "Database architecture"),
    "\n\n# ER diagram\n" + img("diagrams/er.png", "Figure 3 — Core entity-relationship diagram"),
    section("SECURITY.md", "Authentication, authorization & security architecture"),
    section("DEPLOYMENT.md", "Deployment architecture"),
    section("TESTING.md", "Testing strategy"),
    section("INCIDENT_RUNBOOK.md", "Reliability, observability & incident handling"),
    section("docs/FINAL_ASSESSMENT_REPORT.md", "Verification status, trade-offs & limitations"),
]

DOC2 = [
    """# Executive summary

SupplySphere is a working manufacturing operations platform: a React/Next.js frontend, an Express/PostgreSQL business API that owns all data and rules, and a Python/FastAPI service for MRP and analytics. It ships with a deterministic synthetic dataset so an evaluator sees a populated plant immediately, and it is designed to run at zero cost on Cloudflare Pages, Render Free and Neon Free.

Verified locally: 84 API tests, 25 Python tests, 13 frontend unit tests and 7 Playwright end-to-end journeys pass; production dependency audits are clean.

# Project introduction

The fictional company runs a pump & fan assembly plant in Pune and a fabrication plant in Chennai with five warehouses, twelve suppliers and five customers. SupplySphere covers the full flow from purchase requisition to customer delivery, with traceability at batch level.

# Business workflow

Requisition → purchase order → approval → supplier acknowledgement → goods receipt (batch + incoming inspection) → stock ledger → BOM / MRP → work order → material reservation → issue → production output batch → final inspection → finished goods → dispatch → delivery. Incidents and analytics observe the whole chain.
""" + img("diagrams/architecture.png", "Figure 1 — Platform architecture"),
    section("docs/submission/_roles.md", "Application modules, roles and features", drop_title=False),
    "\n\n# Dashboard capabilities\n\nThe executive dashboard computes procurement spend, PO status mix, supplier performance, inventory valuation by class, low-stock alerts, raw-material availability, line utilisation, work-order status, production yield, quality rejection rate, finished goods, dispatch on-time %, outstanding supplier deliveries and open incidents — all from live records, refreshed every minute.\n" + shots([("02-dashboard", "Executive dashboard")]),
    "\n\n# Supplier management\n" + shots([("03-suppliers", "Supplier directory with performance scores"), ("04-supplier-detail", "Supplier profile, documents and PO history")]),
    "\n\n# Procurement workflow\n\nDraft POs are created with server-computed totals, submitted, approved within the approver's limit (and never by their creator), acknowledged by the supplier in the portal, then received in one or more deliveries.\n" + shots([("05-purchase-orders", "Purchase orders")]),
    "\n\n# Goods receipt workflow\n\nEach receipt locks the PO, rejects duplicate delivery notes, validates open quantities, creates a batch per line, posts accepted quantity to the ledger and opens an incoming inspection.\n" + shots([("06-goods-receipts", "Goods receipts")]),
    "\n\n# Inventory workflow\n" + shots([("07-warehouses", "Warehouse overview, reconciliation and balances"), ("08-inventory-ledger", "Immutable inventory ledger")]),
    "\n\n# BOM and MRP\n" + shots([("09b-bom-detail", "BOM versions, validation and explosion"), ("10-mrp", "MRP recommendations with explanations")]),
    "\n\n# Production workflow\n" + img("diagrams/workorder-states.png", "Work-order state machine") + shots([("11-production", "Production planning: capacity heat-map and queue"), ("12b-work-order-detail", "Work order detail: stepper, materials and actions")]),
    "\n\n# Quality management\n\nFailed checks or MAJOR/CRITICAL defects place the batch on hold; only a quality inspector can release, rework or scrap it, and held batches cannot be planned, readied or shipped.\n" + shots([("13-quality", "Quality inspections")]),
    "\n\n# Dispatch workflow\n" + shots([("14-finished-goods", "Finished goods by batch with quality lock"), ("15-dispatch", "Dispatch management")]),
    "\n\n# Analytics\n" + shots([("17-analytics", "Operations analytics (FastAPI)")]),
    "\n\n# Incident management\n" + shots([("18-incidents", "Incident centre"), ("18b-incident-detail", "Live inspection, correction and verification")]),
    section("DEMO_GUIDE.md", "Demo accounts and demo scenarios"),
    "\n\n# Setup instructions\n\n```bash\ngit clone https://github.com/Pooja-314/supplysphere && cd supplysphere\ndocker compose up --build\n# web http://localhost:3000 · API docs http://localhost:4000/api/docs · analytics http://localhost:8000/docs\n```\n\nWithout Docker: see README (npm ci, prisma generate, migrate deploy, seed, dev servers).\n",
    "\n\n# Application navigation\n\nThe sidebar groups pages by domain (Overview, Procurement, Warehouse, Planning & Production, Quality & Dispatch, Operations) and shows only pages the signed-in role may use; suppliers land in their portal.\n" + shots([("20b-permission-matrix", "Role → permission matrix"), ("19-audit", "Audit history"), ("16-integrations", "Integration centre")]),
    section("API_DOCUMENTATION.md", "API access"),
    "\n\n# Test evidence\n\n| Suite | Result |\n|---|---|\n| API (Vitest + Supertest + PostgreSQL) | 84 / 84 passed · 87.7 % statement coverage |\n| Python (pytest) | 25 / 25 passed · 96 % coverage |\n| Frontend unit (Vitest + RTL) | 13 / 13 passed |\n| Playwright E2E | 7 / 7 passed |\n| MRP benchmark | 500 FG / 1,500 raw / 5,000 orders in ≈0.3 s, conservation OK |\n| npm audit (prod) / pip-audit | 0 vulnerabilities |\n\nFull logs: `docs/evidence/`.\n",
    "\n\n# CI evidence\n\nThe GitHub Actions workflow (`.github/workflows/ci.yml`, 7 jobs) is committed, and every step was reproduced locally. It has **not yet run on GitHub** because the repository could not be pushed from the build environment (no push permission). No green badge is claimed until GitHub shows a successful run.\n",
    section("DEPLOYMENT.md", "Deployment details"),
    section("docs/FINAL_ASSESSMENT_REPORT.md", "Known limitations and self-assessment"),
    "\n\n# Conclusion\n\nSupplySphere demonstrates an integrated, rule-enforcing manufacturing platform: an immutable ledger with concurrency-safe reservations, a backend work-order engine, explainable MRP, quality gates that truly block dispatch, safe sandbox integrations and a reproducible incident centre — all tested, documented and ready for free-tier deployment once pushed and configured.\n",
]

COVER = """<div class="cover"><div class="brand">S</div><h1 class="t">{title}</h1><p class="sub">SupplySphere — Procurement, Warehouse, Production Planning &amp; Quality Management Platform</p>
<p class="meta">Project 15 · Supply Chain &amp; Manufacturing<br/>Pooja Singh · github.com/Pooja-314/supplysphere<br/>Version 1.0 · {date}</p></div>"""

CSS = """
@page { size: A4; margin: 18mm 16mm 20mm 16mm; }
body { font-family: 'Inter','Segoe UI','DejaVu Sans',sans-serif; font-size: 10.5pt; line-height: 1.5; color: #0f172a; }
h1 { font-size: 19pt; color: #1e40af; border-bottom: 2px solid #dbeafe; padding-bottom: 4px; page-break-before: always; margin-top: 0; }
h2 { font-size: 14pt; color: #1e3a8a; margin-top: 18px; } h3 { font-size: 12pt; color: #334155; } h4 { font-size: 11pt; }
table { border-collapse: collapse; width: 100%; margin: 8px 0 12px; font-size: 9pt; page-break-inside: auto; }
th { background: #eff6ff; color: #1e3a8a; text-align: left; } th, td { border: 1px solid #cbd5e1; padding: 4px 6px; vertical-align: top; }
tr { page-break-inside: avoid; }
code { background: #f1f5f9; padding: 0 3px; border-radius: 3px; font-size: 9pt; } pre { background: #0f172a; color: #e2e8f0; padding: 10px; border-radius: 6px; font-size: 8.5pt; white-space: pre-wrap; }
pre code { background: none; color: inherit; }
figure { margin: 10px 0 16px; text-align: center; page-break-inside: avoid; } img { max-width: 100%; max-height: 210mm; border: 1px solid #e2e8f0; }
figcaption { font-size: 9pt; color: #475569; font-style: italic; margin-top: 4px; }
.cover { height: 250mm; display: flex; flex-direction: column; justify-content: center; }
.cover .brand { width: 64px; height: 64px; border-radius: 12px; background: #1d4ed8; color: #fff; font: 700 36px sans-serif; display: grid; place-items: center; }
.cover .t { border: none; page-break-before: avoid; font-size: 28pt; color: #0f172a; margin-top: 24px; } .cover .sub { font-size: 13pt; color: #334155; } .cover .meta { margin-top: 40px; color: #475569; }
nav#TOC { page-break-before: always; } nav#TOC::before { content: "Table of contents"; display: block; font-size: 19pt; color: #1e40af; margin-bottom: 8px; }
nav#TOC ul { list-style: none; padding-left: 14px; } nav#TOC > ul { padding-left: 0; } nav#TOC a { color: #0f172a; text-decoration: none; } nav#TOC > ul > li { margin-top: 4px; font-weight: 600; } nav#TOC li li { font-weight: 400; font-size: 9.5pt; }
"""

async def to_pdf(html, pdf):
    from playwright.async_api import async_playwright
    async with async_playwright() as p:
        b = await p.chromium.launch(channel="chrome")
        pg = await b.new_page()
        await pg.goto(f"file://{html}")
        await pg.pdf(path=str(pdf), format="A4", print_background=True, display_header_footer=True,
                     header_template="<div></div>",
                     footer_template="<div style='font-size:8px;width:100%;padding:0 16mm;color:#64748b;display:flex;justify-content:space-between'><span>SupplySphere</span><span><span class='pageNumber'></span> / <span class='totalPages'></span></span></div>",
                     margin={"top": "16mm", "bottom": "18mm", "left": "14mm", "right": "14mm"})
        await b.close()

def build(name, title, parts):
    md = HERE / f"{name}.md"
    md.write_text(f"---\ntitle: \"{title}\"\n---\n" + "".join(parts))
    (HERE / "_style.css").write_text(CSS)
    html = HERE / f"_{name}.html"
    cover = HERE / "_cover.html"; cover.write_text(COVER.format(title=title, date=datetime.date.today().strftime("%d %B %Y")))
    subprocess.run(["pandoc", str(md), "-o", str(html), "--standalone", "--toc", "--toc-depth=2", "--embed-resources", "--css", str(HERE / "_style.css"),
                    "-B", str(cover), "--metadata", "pagetitle=" + title, "-V", "title="], check=True, cwd=ROOT)
    asyncio.run(to_pdf(html, HERE / f"{name}.pdf"))
    html.unlink(); cover.unlink()

build("SupplySphere_Architecture_and_Technical_Implementation", "Architecture and Technical Implementation", DOC1)
build("SupplySphere_Project_Overview_and_Demonstration_Guide", "Project Overview and Demonstration Guide", DOC2)
(HERE / "_style.css").unlink()
print("ok")
