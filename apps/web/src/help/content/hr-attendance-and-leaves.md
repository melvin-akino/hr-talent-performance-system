---
id: hr-attendance-and-leaves
title: Daily Timekeeping, Kiosk & Leave Requests
summary: How employees clock in/out on Web or Biometric Kiosk, request shift swaps or OT, and file leave applications.
section: basics
audience: [everyone]
routes: ["/attendance", "/kiosk", "/leaves"]
keywords: [attendance, timekeeping, dtr, clock, kiosk, pin, shift, swap, overtime, leave, sil, faq]
order: 12
features: [feature_time_attendance, feature_leave_management]
---

:::diagram attendance-kiosk-flow

## Know-How: Daily Timekeeping & Biometric Kiosk (`/attendance` & `/kiosk`)

:::steps
- Web Clock-In / Clock-Out — Click **Web Clock In** (and **Clock Out Now** at shift end) on your Attendance workspace. Hours worked, regular OT (+25%), night shift differential (+10%), and tardiness minutes are calculated automatically per DOLE rules.
- Punch at the Biometric Kiosk — On `/kiosk`, enter your **Employee Number** and your 4–6 digit **Kiosk PIN** (assigned by HR) to punch in or out on shared terminal devices.
- Request Shift Swaps & OB Trips — Under **Shift Swapping & Comp-Off** or **Official Business (OB)**, submit a mutual swap or field trip request for your manager to approve.
- File OT or Missed-Punch Adjustments — Open **OT & Adjustments** and click **+ File OT / Adjustment** for overtime pre-approval or missed clock-ins. Once approved, your DTR ledger updates automatically.
:::

:::diagram leave-approval-chain

## Know-How: Filing a Leave Application (`/leaves`)

:::steps
- Check Your Leave Balances — Open **Leaves** (`/leaves`) to view your available SIL, Vacation, Sick, and statutory leave credits.
- Submit a Leave Request — Click **+ File Leave Application**, select the leave type, start/end dates, and reason. The form checks automatically for overlapping pending or approved leaves.
- Track Approval — Once your manager or HR approves the request, your leave balance deducts automatically and your DTR reflects the approved leave.
:::

## Frequently asked questions

:::faq
- Why was my leave application blocked with an overlap error? — The system enforces non-overlapping leave rules: you cannot submit a new leave request for dates already covered by a pending or approved leave. Cancel or adjust the existing request first.
- What happens when my OT or Timesheet Adjustment is approved? — Approving a pending adjustment updates or creates your `attendance_record` for that work date with `approved` status so it is included in the next payroll cutoff.
- Where do I get or reset my Kiosk PIN? — Ask your HR Administrator to set or reset your 4–6 digit PIN in **Biometrics & Kiosk Enrollment**.
:::
