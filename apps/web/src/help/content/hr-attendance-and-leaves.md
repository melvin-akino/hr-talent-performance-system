---
id: hr-attendance-and-leaves
title: Timekeeping, Kiosk & Leave Management
summary: Know-hows and FAQs for clocking in/out, Biometric Kiosk, Shift Roster, OT adjustments, NTE memos, and statutory leaves.
section: basics
audience: [everyone]
routes: ["/attendance", "/kiosk", "/leaves"]
keywords: [attendance, timekeeping, dtr, clock, kiosk, pin, shift, roster, swap, overtime, tardiness, nte, memo, business trip, meal voucher, holiday, leave, sil, faq]
order: 12
features: [feature_time_attendance, feature_leave_management]
---

## Know-How: Daily Timekeeping & Biometric Kiosk (`/attendance` & `/kiosk`)

:::steps
- Web Clock-In / Clock-Out — Click **Web Clock In** (and **Clock Out Now** at shift end) on the Attendance workspace. Hours worked, regular OT (+25%), night shift differential (+10%), and tardiness minutes are calculated automatically per DOLE rules.
- Enroll & Use Biometric Kiosk — HR opens **Biometrics & Kiosk Enrollment** to assign a 4–6 digit PIN per employee. Staff then punch in or out on `/kiosk` using their Employee Number and PIN.
- Log Manual DTR & Approve — Supervisors or HR can click **+ Manual DTR Entry** for field/missed logs, and click **Approve** on DTR rows so hours flow into payroll.
- Assign Shift Rosters & Handle Swaps — Open **Shift Roster** and click **+ Assign Batch Roster** to schedule employees across a date range. Staff can request mutual swaps under **Shift Swapping & Comp-Off**, and managers approve them in one click.
- File OT & Timesheet Adjustments — Open **OT & Adjustments** and click **+ File OT / Adjustment** for overtime pre-approval or missed-punch corrections; approving an adjustment updates the DTR ledger automatically.
:::

## Know-How: Leave Applications & HR Allocations (`/leaves`)

:::steps
- Seed Statutory Leaves & Allocate Credits — HR Administrators click **+ Allocate Leave Credits** on `/leaves` (or seed statutory leaves in System Setup -> Leave Policies) to grant annual SIL, Vacation, Sick, and parental leave balances.
- File a Leave Request — Click **+ File Leave Application**, choose the leave type, dates, and reason. The form checks automatically for overlapping pending or approved leaves.
- Approve or Reject — Managers and HR review pending requests in the **Leave Applications Ledger** and click **Approve** or **Reject**. Approved leaves deduct from the employee's remaining balance automatically.
:::

## Frequently asked questions

:::faq
- Why was my leave application blocked with an overlap error? — The database enforces non-overlapping leave rules: you cannot submit a new leave request for dates already covered by a pending or approved leave. Cancel or adjust the existing request first.
- What happens when an OT or Timesheet Adjustment is approved? — Approving a pending adjustment updates or creates the employee's `attendance_record` for that work date with `approved` status so it is included in the next payroll cutoff.
- How does the Habitual Tardiness Watchlist work? — Employees with recurring late clock-ins appear on **Tardiness & NTE Memos**. HR can click **Issue NTE Memo** to generate a numbered Notice to Explain with a 5-day response deadline and notify the employee.
- Where do Holiday pay rates come from? — Statutory regular (200%) and special non-working (130%) holidays are configured under **Holidays** (and **+ Add Holiday**), and apply automatically to DTR and payroll computations.
:::
