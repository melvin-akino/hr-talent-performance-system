---
id: hr-payroll-and-tax
title: Philippine Payroll, 13th Month & Statutory Reports
summary: How payroll runs, Maker-Checker approval, compensation profiles, 13th month pay, and BIR/statutory exports work.
section: administering
audience: [everyone]
routes: ["/payroll", "/my-payslips"]
keywords: [payroll, payslip, bir, 2316, 1601c, 1604c, alphalist, 13th month, sss, philhealth, pagibig, train, loans, service charge, compensation, bank]
order: 58
features: [feature_ph_payroll, feature_bank_disbursement, feature_bir_statutory_gen]
---

## For employees: My Payslips & BIR Form 2316

Open **My Payslips** (`/my-payslips`) to view and print your itemised payslips once a payroll run is disbursed, including basic pay, overtime, night differential, de minimis allowances, SSS/PhilHealth/Pag-IBIG contributions, TRAIN Law withholding tax, and loan deductions. You can also generate and print your annual **BIR Form 2316** certificate.

## For HR & Finance: Running Payroll (`/payroll`)

1. **Compensation & Bank Profiles** — Set each employee's monthly base rate, minimum wage earner (MWE) exemption status, tax-free de minimis allowances (rice, clothing, laundry, medical), branch assignment, statutory IDs (TIN, SSS, PhilHealth, Pag-IBIG), and bank account.
2. **Compute Payroll Run** — Select the branch (or all branches), cutoff dates, and run type (`quindena_1`, `quindena_2`, or `monthly`). Active loans, approved DTR overtime/tardiness, and statutory brackets are applied automatically.
3. **Maker-Checker Approval & Disbursement** — When `enforce_payroll_maker_checker` is enabled in System Setup, the preparer who computed the run cannot approve it; a second authorised approver must approve before disbursement. Disbursing settles loan amortisations and notifies employees.
4. **Bank & Statutory Exports** — Export corporate batch credit CSVs (**BPI, BDO, Metrobank, UnionBank**) and statutory transmittals (**SSS R-3 / WISP, PhilHealth EPRS RF-1, Pag-IBIG MCRF, BIR 1601-C**).

## 13th Month Pay & Year-End Tax Reconciliation

Under the **13th Month & Year-End Tax** tab:

- **13th Month Pay (PD 851)** — Previews `YTD Basic Pay / 12` (or pro-rated salary estimate) with the ₱90,000 non-taxable ceiling, and generates a `thirteenth_month` payroll run in one click.
- **Annualized Year-End Tax (BIR 1604-C)** — Compares annual TRAIN Law tax due against YTD tax withheld per employee to show exact year-end **Tax Refunds** or **Tax Still Due**, and exports the **BIR 1604-C Alphalist CSV**.
