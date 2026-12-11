---
id: hr-payroll-and-tax
title: Running Philippine Payroll, 13th Month & BIR Reports
summary: HR Admin guide for payroll runs, Maker-Checker approval, compensation profiles, 13th month pay, and BIR/bank exports.
section: administering
audience: [hr_admin, hr_partner]
routes: ["/payroll"]
keywords: [payroll, bir, 1601c, 1604c, alphalist, 13th month, sss, philhealth, pagibig, train, loans, service charge, compensation, bank, maker-checker, faq]
order: 58
features: [feature_ph_payroll, feature_bank_disbursement, feature_bir_statutory_gen]
---

:::diagram ui-payroll-run

## Know-How: Running Quindena Payroll (`/payroll`)

:::steps
- [1] Configure Compensation & Bank Profiles — Open **Compensation & Bank Profiles** and click **Edit Pay Profile** to set monthly rate, Minimum Wage Earner (MWE) flag, tax-free de minimis allowances, branch, TIN/SSS/PhilHealth/Pag-IBIG numbers, and bank account.
- [2] Compute the Payroll Run — Click **+ Compute Payroll Run**, select the branch (or all branches), cutoff dates, and run type (`quindena_1`, `quindena_2`, or `monthly`). Active loans, approved DTR overtime/tardiness, and statutory brackets are applied automatically.
- [3] Maker-Checker Approval — When `enforce_payroll_maker_checker` is enabled in System Setup, the preparer who computed the run cannot approve it. A second authorised approver opens the run and clicks **Approve Payroll Run**.
- [4] Disburse & Export — Click **Disburse & Lock Run** to settle active loan amortisations and notify employees, then export corporate bank batch CSVs (**BPI, BDO, Metrobank, UnionBank**) and statutory transmittals (**SSS R-3 / WISP, PhilHealth EPRS RF-1, Pag-IBIG MCRF, BIR 1601-C**).
:::

:::diagram payroll-pipeline

## Know-How: 13th Month Pay & Year-End Tax Reconciliation

:::steps
- Preview 13th Month Pay (PD 851) — Open **13th Month & Year-End Tax** and select the fiscal year to preview `YTD Basic Pay / 12` (or pro-rated salary estimate) with the ₱90,000 non-taxable ceiling.
- Generate 13th Month Payroll Run — Click **+ Generate 13th Month Payroll Run** to create a `thirteenth_month` run ready for approval and disbursement.
- Reconcile Annual Tax & Export BIR 1604-C — Review **Annualized Year-End TRAIN Law Tax Reconciliation** for exact **Refunds** or **Tax Still Due** per employee, and click **Export BIR 1604-C Alphalist (.csv)**.
:::

:::warning
Never approve your own payroll run when Maker-Checker governance is active. The system blocks self-approval at the API level (`403 Forbidden`) to protect audit compliance.
:::

## Frequently asked questions

:::faq
- Why can't the person who computed a payroll run approve it? — Strict Maker-Checker (`enforce_payroll_maker_checker`) requires separation of duties: one authorised person prepares the computation and a different approver signs off before disbursement.
- Why is a Minimum Wage Earner's withholding tax ₱0.00? — Employees marked as **MWE** in Compensation Profiles are statutorily exempt from income tax withholding on basic pay, overtime, night differential, and holiday pay under Philippine law.
- How are SSS, Pag-IBIG, and company loans deducted? — Active loans in **SSS / Pag-IBIG Loans** automatically deduct one cutoff amortisation per payroll run and update the remaining balance when the run is disbursed.
:::
