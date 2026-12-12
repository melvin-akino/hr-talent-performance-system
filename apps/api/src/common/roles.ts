import { ForbiddenException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { RequestContext } from '../db/db.service';

export const HR_ADMIN_ROLES = ['hr_admin', 'hr_partner'];
export const HR_AND_MANAGER_ROLES = ['hr_admin', 'hr_partner', 'manager'];

/** Zod schema that accepts only http:// and https:// URLs (blocks javascript:, data:, vbscript:). */
export const safeHttpUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .url('Must be a valid URL')
  .refine(
    (val) => {
      try {
        const parsed = new URL(val);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: 'URL must use http:// or https://' },
  );

/** Sanitizes an arbitrary filename for Content-Disposition headers. */
export function sanitizeFilename(raw: string, fallback = 'document'): string {
  const base = (raw || '')
    .split(/[/\\]/)
    .pop()!
    .replace(/[\r\n\0"';]/g, '')
    .replace(/[^a-zA-Z0-9._\s-]/g, '_')
    .trim();
  return base.length > 0 ? base.slice(0, 180) : fallback;
}

/** Looks up the authenticated caller's active role codes from DB inside the current transaction. */
export async function getCallerRoles(client: PoolClient, ctx: RequestContext): Promise<string[]> {
  const res = await client.query<{ code: string; is_security_admin: boolean }>(
    `SELECT DISTINCT r.code::text, r.is_security_admin
       FROM role_assignment ra
       JOIN app_role r ON r.id = ra.role_id
      WHERE ra.employee_id = $1
        AND ra.org_id = app.current_org_id()
        AND ra.effective_from <= CURRENT_DATE
        AND (ra.effective_to IS NULL OR CURRENT_DATE < ra.effective_to)`,
    [ctx.employeeId],
  );
  const codes = res.rows.map((r) => r.code);
  if (res.rows.some((r) => r.is_security_admin) && !codes.includes('hr_admin')) {
    codes.push('hr_admin');
  }
  return codes;
}

/** Throws ForbiddenException unless caller holds at least one of the allowed DB roles. */
export async function requireRoles(
  client: PoolClient,
  ctx: RequestContext,
  allowed: string[],
  message?: string,
): Promise<string[]> {
  const roles = await getCallerRoles(client, ctx);
  if (!roles.some((r) => allowed.includes(r))) {
    throw new ForbiddenException(
      message ?? `Insufficient permissions. Required role: ${allowed.join(' or ')}`,
    );
  }
  return roles;
}

/** Checks whether the caller is HR/Admin or has an active reporting_line over targetEmployeeId. */
export async function isManagerOrHrOf(
  client: PoolClient,
  ctx: RequestContext,
  targetEmployeeId: string,
): Promise<{ allowed: boolean; isHr: boolean; isDirectManager: boolean }> {
  const roles = await getCallerRoles(client, ctx);
  const isHr = roles.some((r) => HR_ADMIN_ROLES.includes(r));
  if (isHr) {
    return { allowed: true, isHr: true, isDirectManager: false };
  }

  const rlRes = await client.query<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1
         FROM reporting_line rl
        WHERE rl.org_id = app.current_org_id()
          AND rl.employee_id = $1
          AND rl.supervisor_employee_id = $2
          AND rl.effective_from <= CURRENT_DATE
          AND (rl.effective_to IS NULL OR CURRENT_DATE < rl.effective_to)
     ) AS ok`,
    [targetEmployeeId, ctx.employeeId],
  );
  const isDirectManager = Boolean(rlRes.rows[0]?.ok);
  return {
    allowed: isDirectManager || roles.includes('manager'),
    isHr: false,
    isDirectManager,
  };
}
