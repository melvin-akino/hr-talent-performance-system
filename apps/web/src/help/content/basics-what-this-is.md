---
id: what-this-is
title: What this system is for
summary: Overview of the modular HRIS, Timekeeping, Leaves, Philippine Payroll, Self-Service, and Performance modules.
section: basics
audience: [everyone]
routes: ["/home", "/ess", "/help"]
keywords: [overview, start, new, introduction, hris, payroll, timekeeping, attendance, leave, performance, faq]
order: 1
---

This platform is a modular **Philippine Enterprise HRIS & Payroll** system. Depending on the modules licensed by your organisation, your sidebar shows only the areas enabled for your company and role.

## Core modules

- **Core HR & Self-Service (ESS)** — Employee Directory, 201 File & Policy Vault (with policy acknowledgment), Certificate of Employment (COE), profile change requests, company bulletins, Expense/Asset/Training Operations, Recruitment & Audit Trail, and Offboarding Clearance & Final Pay.
- **Timekeeping, Attendance & Leaves** — Web Clock-In/Out, Biometric Kiosk Terminal, Daily Time Records (DTR) with DOLE OT/NSD computation, Shift Roster, Shift Swaps, OT & Timesheet Adjustments, Tardiness & NTE Memos, Official Business Trips, and Statutory/Company Leave Management.
- **Philippine Payroll & Statutory** — Quindena and monthly payroll runs with strict Maker-Checker approval, SSS (2025 + WISP), PhilHealth, Pag-IBIG, TRAIN Law withholding tax, Compensation & Bank Profile editor, 13th Month Pay (PD 851), Annualized Year-End Tax Reconciliation (BIR 1604-C Alphalist & BIR 2316), Bank Disbursement CSV exports, Employee Loans, and RA 11360 Service Charge pools.
- **Goals, KPIs & Performance** *(when enabled)* — Goals, check-ins, KPI Library, Task Metrics, Evaluations, Review Cycles, 360° Feedback, Competencies, Development Plans, and PIPs.

## Quick start know-how

:::steps
- Check your sidebar — Only modules enabled for your company and role appear in the left menu. Click any group heading to expand or collapse it.
- Review your 201 & self-service profile — Open **Self-Service & Bulletin** (`/ess`) to verify your contact details, download policies, or request a Certificate of Employment (COE).
- Use the Help Center (`/help`) — Search any topic, expand step-by-step Know-Hows, or check module FAQs whenever you need guidance.
:::

## Why two people see different numbers

Everybody uses the same screens, but **Row-Level Security (RLS)** and **role & feature permissions** control what you see:

:::diagram who-sees-what

:::note
You can always see your own 201 profile, payslips, leave balances, and (if enabled) your own goals and reviews. Managers see their direct reports, and HR Administrators manage organisation-wide records and System Setup.
:::

## Frequently asked questions

:::faq
- Why do I not see Payroll or Performance in my sidebar? — Each company licenses only the modules it needs, and each role sees only the screens it is authorised to use. If you believe you are missing access, contact your HR Administrator.
- Can I see my team's records if I am a manager? — Yes. Managers see direct reports under **My Team** and can approve their team's DTR, leave applications, and (when enabled) goals and reviews.
- Is my payslip and 201 data private from other employees? — Yes. Row-Level Security is enforced inside PostgreSQL on every query, so employees can never view another employee's compensation, payslips, or 201 files.
:::
