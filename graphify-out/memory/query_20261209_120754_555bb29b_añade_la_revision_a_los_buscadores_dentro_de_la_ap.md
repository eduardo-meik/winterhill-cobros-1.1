---
type: "query"
date: "2026-12-09T12:07:54.478005+00:00"
question: "Añade la revision a los buscadores dentro de la app y crea un markdown."
contributor: "graphify"
outcome: "useful"
source_nodes: ["SearchBar()", "PaymentsPage.jsx", "ReportFilters.jsx", "usePaymentsFeesQuery.js"]
---

# Q: Añade la revision a los buscadores dentro de la app y crea un markdown.

## Answer

Expanded from original query via graph vocab: [search, student, guardian, payment, fee, query, filter, fetch, enrollment, course]. Reviewed search flows for students, guardians, payments, selectors, reports, promotion, assisted enrollment, and debt renegotiation. Findings: local list searches depend on fetched datasets capped at 1000 rows; async guardian searches can return stale results; text normalization is inconsistent; one PostgREST .or filter interpolates raw query input; debt renegotiation returns 10 unsorted matches. Added prioritized staged plan and criteria to docs/PLAN_CAMBIOS_AUDITORIA.md; direct source review supplements the graph, which covers src only.

## Outcome

- Signal: useful

## Source Nodes

- SearchBar()
- PaymentsPage.jsx
- ReportFilters.jsx
- usePaymentsFeesQuery.js