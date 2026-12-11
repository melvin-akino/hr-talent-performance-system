---
id: administering-setup-and-packages
title: System Setup, Branches, Roles & Governance
summary: Know-hows and FAQs for managing branches, user roles, employment types, ranks, positions, and HR/Payroll policies in Setup.
section: administering
audience: [hr_admin]
routes: ["/setup"]
keywords: [setup, branch, hub, role, access, department, employment type, rank, position, attendance policy, leave policy, payroll policy, maker checker, settings, faq]
order: 59
features: [feature_core_hr, feature_ph_payroll, feature_time_attendance, feature_leave_management]
---

:::diagram setup-rbac-map

The **System Setup** screen (`/setup`) organises all tenant configuration into domains gated by your company's enabled modules.

## Know-How: Organisational Structure & Access Control

:::steps
- Configure Branches & Regional Hubs — Add branches with code, region, address, BIR RDO code, and SSS branch number under **Branches & Regional Hubs**. Inline edit or delete branches with zero assigned staff.
- Assign User Roles — Open **User Roles & Access** to grant or revoke `hr_admin`, `hr_partner`, `manager`, `dept_head`, or `employee` roles per employee.
- Maintain Departments, Employment Types, Ranks & Positions — Create, inline edit, and remove unused records across Core Organisation tabs.
- Enforce Payroll Governance — Under **System Settings**, configure your registered company name, TIN, RDO, and toggle **Strict Payroll Maker-Checker** (`enforce_payroll_maker_checker`).
:::

## Know-How: Module Policies

- **Attendance Policies** — Create, activate/deactivate, or delete work shifts and grace-period rules.
- **Leave Policies** — Seed Philippine statutory leaves, add custom leave types, and toggle active status.
- **Payroll & Tax Policies** — Create, inline edit, or delete regional salary grade matrices and inspect SSS, PhilHealth, Pag-IBIG, and TRAIN Law reference tables.

## Frequently asked questions

:::faq
- Why can't I delete a branch, employment type, rank, or position? — Referential protection prevents deleting any branch, employment type, or position that still has active employees assigned (or a rank still linked to positions). Reassign staff first before deleting.
- What does Strict Payroll Maker-Checker control? — When enabled, the user who clicks Compute Payroll Run cannot click Approve Payroll Run on that same run, ensuring two-person review before disbursement.
- Why do some Setup domains not appear for our company? — Setup tabs follow your tenant's enabled feature flags. For example, Attendance Policies only appears when Time & Attendance is licensed.
:::
