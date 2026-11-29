---
id: hr-payroll-and-tax
title: Philippine Payroll, 13th Month & Statutory Reports
summary: Step-by-step know-how for payroll runs, Maker-Checker approval, compensation profiles, 13th month pay, and BIR/statutory exports.
section: administering
audience: [everyone]
routes: ["/payroll", "/my-payslips"]
keywords: [payroll, payslip, bir, 2316, 1601c, 1604c, alphalist, 13th month, sss, philhealth, pagibig, train, loans, service charge, compensation, bank, faq]
order: 58
features: [feature_ph_payroll, feature_bank_disbursement, feature_bir_statutory_gen]
---

## For employees: My Payslips & BIR Form 2316

Open **My Payslips** (`/my-payslips`) to view and print your itemised payslips once a payroll run is disbursed, including basic pay, overtime, night differential, de minimis allowances, SSS/PhilHealth/Pag-IBIG contributions, TRAIN Law withholding tax, and loan deductions. You can also generate and print your annual **BIR Form 2316** certificate.

## Know-How: Running Quindena Payroll (`/payroll`)

:::steps
- Configure Compensation & Bank Profiles — Open the **Compensation & Bank Profiles** tab and click **Edit Pay Profile** to set each employee's monthly rate, Minimum Wage Earner (MWE) flag, tax-free de minimis allowances, branch, TIN/SSS/PhilHealth/Pag-IBIG numbers, and bank account.
- Compute the Payroll Run — Click **+ Compute Payroll Run**, select the branch (or all branches), cutoff dates, and run type (`quindena_1`, `quindena_2`, or `monthly`). Active loans, approved DTR overtime/tardiness, and statutory brackets are applied automatically.
- Maker-Checker Approval — When `enforce_payroll_maker_checker` is enabled in System Setup, the preparer who computed the run cannot approve it. A second authorised approver (HR Admin or Manager) opens the run and clicks **Approve Payroll Run**.
- Disburse & Export — Click **Disburse & Lock Run** to settle active loan amortisations and notify employees, then export corporate bank batch CSVs (**BPI, BDO, Metrobank, UnionBank**) and statutory transmittals (**SSS R-3 / WISP, PhilHealth EPRS RF-1, Pag-IBIG MCRF, BIR 1601-C**).
:::

## Know-How: 13th Month Pay & Year-End Tax Reconciliation

:::steps
- Preview 13th Month Pay (PD 851) — Open the **13th Month & Year-End Tax** tab and select the fiscal year to preview `YTD Basic Pay / 12` (or pro-rated salary estimate) with the ₱90,000 non-taxable ceiling.
- Generate 13th Month Payroll Run — Click **+ Generate 13th Month Payroll Run** to create a `thirteenth_month` run ready for approval and disbursement.
- Reconcile Annual Tax & Export BIR 1604-C — Review the **Annualized Year-End TRAIN Law Tax Reconciliation** table to see exact **Refunds** or **Tax Still Due** per employee, and click **Export BIR 1604-C Alphalist (.csv)**.
:::

:::warning
Never approve your own payroll run when Maker-Checker governance is active. The system blocks self-approval at the API level (`403 Forbidden`) to protect audit compliance.
:::

## Frequently asked questions

:::faq
- Why can't the person who computed a payroll run approve it? — Strict Maker-Checker (`enforce_payroll_maker_checker`) requires separation of duties: one authorised person prepares the computation and a different approver signs off before disbursement.
- How does the ₱90,000 13th-month tax exemption work? — Under the TRAIN Law, 13th-month pay and other bonuses up to ₱90,000 per calendar year are tax-exempt. Only the excess above ₱90,000 is added to taxable income.
- Why is a Minimum Wage Earner's withholding tax ₱0.00? — Employees marked as **MWE** in Compensation Profiles are statutorily exempt from income tax withholding on basic pay, overtime, night differential, and holiday pay under Philippine law.
- How are SSS, Pag-IBIG, and company loans deducted? — Active loans in the **SSS / Pag-IBIG Loans** tab automatically deduct one cutoff amortisation per payroll run and update the remaining balance when the run is disbursed. You can pause, resume, or mark a loan paid off at any time.
:::
