import { useMemo, useState, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../auth';
import type { Employee } from '../types';
import { articlesFor, fromCompany, loadArticles, type CompanyArticle } from '../help';
import { SECTIONS, type HelpArticle } from '../help/schema';
import { renderMarkdown } from '../help/markdown';
import { Card, EmptyState, PageHead, Section, Tag } from '../components/ds';
import { Spinner } from '../components/ui';

const ALL = loadArticles();

const SECTION_META: Record<string, { label: string; desc: string }> = {
  basics: {
    label: 'Getting Started & Daily HR',
    desc: 'Platform overview, Timekeeping, Kiosk, Leaves, Self-Service, 201 Vault & Offboarding.',
  },
  goals: {
    label: 'Goals & Check-Ins',
    desc: 'Writing measurable goals, weights, and posting monthly progress check-ins.',
  },
  reviews: {
    label: 'Performance Reviews',
    desc: 'Self-reviews, manager evaluations, ratings, and cycle sign-offs.',
  },
  growth: {
    label: 'Competencies, Growth & PIPs',
    desc: 'Competency gaps, development plans, 360° feedback, and improvement plans.',
  },
  managing: {
    label: 'Managing a Team',
    desc: 'Approvals, team monitoring, handling requests, and running team reports.',
  },
  administering: {
    label: 'Payroll, Tax & System Admin',
    desc: 'PH Payroll, 13th Month, BIR 1604-C/2316, System Setup, Roles, and Analytics.',
  },
  reference: {
    label: 'Glossary & Reference',
    desc: 'Terminology, statutory acronyms, and scoring definitions.',
  },
};

function countFaqs(body: string): number {
  const matches = body.match(/:::faq[\s\S]*?:::/g) ?? [];
  let total = 0;
  for (const block of matches) {
    total += block.split(/\r?\n/).filter((l) => /^[-*] /.test(l)).length;
  }
  return total;
}

function hasSteps(body: string): boolean {
  return /:::steps/.test(body);
}

function countDiagrams(body: string): number {
  return (body.match(/^:::diagram\s+/gm) ?? []).length;
}

type RoleLens = 'all' | 'employee' | 'manager' | 'hr';

interface WorkflowNode {
  step: string;
  title: string;
  sub: string;
  articleId: string;
}

const WORKFLOW_MAPS: Record<'employee' | 'manager' | 'hr', { heading: string; nodes: WorkflowNode[] }> = {
  employee: {
    heading: 'Your Employee Journey',
    nodes: [
      { step: '01', title: 'Punch & Leave', sub: 'Web/Kiosk DTR & leave filing', articleId: 'hr-attendance-and-leaves' },
      { step: '02', title: 'Goals & Check-Ins', sub: 'Set targets & log progress', articleId: 'goals-writing' },
      { step: '03', title: 'Reviews & Growth', sub: 'Self-review, 360° & dev plan', articleId: 'reviews-for-employees' },
      { step: '04', title: 'Payslips & 201', sub: 'Payslips, BIR 2316 & COE', articleId: 'basics-my-payslips' },
    ],
  },
  manager: {
    heading: 'Manager Workflow',
    nodes: [
      { step: '01', title: 'Team DTR & Leaves', sub: 'Rosters, approvals & NTEs', articleId: 'managing-attendance-and-leaves' },
      { step: '02', title: 'Goals & Requests', sub: 'Approve targets & changes', articleId: 'managing-goals' },
      { step: '03', title: 'Team Reviews', sub: 'Evaluate & calibrate scores', articleId: 'managing-reviews' },
      { step: '04', title: 'Coaching & PIPs', sub: 'Support plans & sign-offs', articleId: 'pips' },
    ],
  },
  hr: {
    heading: 'HR Admin & Payroll Workflow',
    nodes: [
      { step: '01', title: 'Setup & Roles', sub: 'Branches, packages & access', articleId: 'administering-setup-and-packages' },
      { step: '02', title: 'People & Cycles', sub: 'Org roster & review cycles', articleId: 'administering-people' },
      { step: '03', title: 'Payroll & BIR', sub: 'Quindena, 13th month & 1604-C', articleId: 'hr-payroll-and-tax' },
      { step: '04', title: '201 & Offboarding', sub: 'Vault, clearance & final pay', articleId: 'administering-offboarding-and-ops' },
    ],
  },
};

const ROLE_LABELS: Record<string, string> = {
  employee: 'Employee',
  manager: 'Manager',
  hr_admin: 'HR Admin',
  hr_partner: 'HR Partner',
};

export default function HelpCenter() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [query, setQuery] = useState('');
  const [selectedSection, setSelectedSection] = useState<string>('all');
  const [filterMode, setFilterMode] = useState<'all' | 'diagrams' | 'steps' | 'faq' | 'company'>('all');
  const [roleLens, setRoleLens] = useState<RoleLens>('all');

  const me = useQuery({ queryKey: ['me'], queryFn: () => api<Employee>('/employees/me') });
  const company = useQuery({
    queryKey: ['help-articles'],
    queryFn: () => api<CompanyArticle[]>('/help-articles'),
    retry: false,
  });

  const roles = me.data?.roles ?? ['employee'];
  const features = me.data?.features;

  const isHr = roles.includes('hr_admin') || roles.includes('hr_partner');
  const isManager = roles.includes('manager');

  const availableLenses = useMemo(() => {
    const lenses: { id: RoleLens; label: string }[] = [{ id: 'all', label: 'All My Guides' }];
    if (isManager || isHr) {
      lenses.push({ id: 'employee', label: 'Employee Guides' });
    }
    if (isManager) {
      lenses.push({ id: 'manager', label: 'Manager Guides' });
    }
    if (isHr) {
      lenses.push({ id: 'hr', label: 'HR Admin Guides' });
    }
    return lenses;
  }, [isManager, isHr]);

  const visibleArticles = useMemo<HelpArticle[]>(() => {
    const product = articlesFor(ALL, roles, features);
    const comp = company.data ? articlesFor(fromCompany(company.data), roles, features) : [];
    return [...product, ...comp];
  }, [roles, features, company.data]);

  const filteredArticles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return visibleArticles.filter((a) => {
      if (roleLens === 'employee' && !a.audience.includes('everyone') && !a.audience.includes('employee')) {
        return false;
      }
      if (roleLens === 'manager' && !a.audience.includes('manager')) {
        return false;
      }
      if (roleLens === 'hr' && !a.audience.includes('hr_admin') && !a.audience.includes('hr_partner')) {
        return false;
      }
      if (selectedSection !== 'all' && a.section !== selectedSection) return false;
      if (filterMode === 'diagrams' && countDiagrams(a.body) === 0) return false;
      if (filterMode === 'steps' && !hasSteps(a.body)) return false;
      if (filterMode === 'faq' && countFaqs(a.body) === 0) return false;
      if (filterMode === 'company' && a.origin !== 'company') return false;
      if (!q) return true;
      return [a.title, a.summary, a.body, ...a.keywords].join(' ').toLowerCase().includes(q);
    });
  }, [visibleArticles, roleLens, selectedSection, filterMode, query]);

  const activeWorkflow = useMemo(() => {
    const key: 'employee' | 'manager' | 'hr' =
      roleLens === 'hr' || (roleLens === 'all' && isHr)
        ? 'hr'
        : roleLens === 'manager' || (roleLens === 'all' && isManager)
          ? 'manager'
          : 'employee';
    const map = WORKFLOW_MAPS[key];
    const visibleIds = new Set(visibleArticles.map((a) => a.id));
    return {
      heading: map.heading,
      nodes: map.nodes.filter((n) => visibleIds.has(n.articleId)),
    };
  }, [roleLens, isHr, isManager, visibleArticles]);

  const requestedId = searchParams.get('article');
  const [activeId, setActiveId] = useState<string | null>(requestedId);

  useEffect(() => {
    if (requestedId) setActiveId(requestedId);
  }, [requestedId]);

  const activeArticle =
    filteredArticles.find((a) => a.id === activeId) ||
    visibleArticles.find((a) => a.id === activeId) ||
    filteredArticles[0] ||
    null;

  const sectionStats = useMemo(() => {
    return SECTIONS.map((sec) => {
      const items = visibleArticles.filter((a) => a.section === sec);
      const faqs = items.reduce((sum, a) => sum + countFaqs(a.body), 0);
      return { id: sec, items, faqs, meta: SECTION_META[sec] };
    }).filter((s) => s.items.length > 0);
  }, [visibleArticles]);

  const totalFaqs = useMemo(
    () => visibleArticles.reduce((sum, a) => sum + countFaqs(a.body), 0),
    [visibleArticles],
  );

  if (me.isLoading) return <Spinner />;

  const selectArticle = (id: string) => {
    setActiveId(id);
    setSearchParams({ article: id }, { replace: true });
  };

  const quickTargetRoute = activeArticle?.routes.find((r) => !r.includes(':') && r !== '/help');

  const roleScopeLabel = roles
    .map((r) => ROLE_LABELS[r] ?? r)
    .filter((v, i, arr) => arr.indexOf(v) === i)
    .join(' · ');

  return (
    <Section>
      <PageHead title="Help Center, Diagrams & Know-Hows">
        <Tag tone="accent">Viewing as: {roleScopeLabel}</Tag>
        <Tag tone="neutral">{visibleArticles.length} Guides</Tag>
        <Tag tone="neutral">{totalFaqs} FAQs</Tag>
      </PageHead>

      {/* Search & Filter Hero */}
      <Card elevated style={{ marginBottom: 'var(--space-4)', padding: '20px' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
            <div>
              <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 600 }}>
                How can we help you today?
              </h2>
              <p style={{ margin: '4px 0 0 0', fontSize: '14.5px', color: 'var(--color-muted)' }}>
                Visual workflow diagrams, step-by-step know-hows, and FAQs tailored to your role and enabled modules.
              </p>
            </div>
            {availableLenses.length > 1 && (
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                {availableLenses.map((lens) => (
                  <button
                    key={lens.id}
                    type="button"
                    onClick={() => setRoleLens(lens.id)}
                    className={roleLens === lens.id ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm'}
                  >
                    {lens.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              type="search"
              className="input"
              placeholder="Search payroll, 13th month, BIR 1604-C, kiosk PIN, leave overlap, 201 vault, setup..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ flex: '1 1 320px' }}
            />
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              {(
                [
                  { id: 'all', label: 'All Topics' },
                  { id: 'diagrams', label: 'Visual Diagrams' },
                  { id: 'steps', label: 'Step-by-Step Know-Hows' },
                  { id: 'faq', label: 'With FAQs' },
                  { id: 'company', label: 'Company Policies' },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setFilterMode(pill.id)}
                  className={filterMode === pill.id ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'}
                >
                  {pill.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </Card>

      {/* Role-Specific Interactive Workflow Map */}
      {activeWorkflow.nodes.length > 0 && (
        <Card style={{ marginBottom: 'var(--space-4)', padding: '16px 20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
            <div>
              <strong style={{ fontSize: '14.5px' }}>{activeWorkflow.heading}</strong>
              <span style={{ marginLeft: '8px', fontSize: '13px', color: 'var(--color-muted)' }}>
                Click any stage to jump straight to its diagram and guide
              </span>
            </div>
            <Tag tone="accent">Role-Scoped Map</Tag>
          </div>
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
            gap: '10px',
          }}>
            {activeWorkflow.nodes.map((node, idx) => {
              const isSelected = activeArticle?.id === node.articleId;
              return (
                <button
                  key={node.articleId}
                  type="button"
                  onClick={() => {
                    setSelectedSection('all');
                    setFilterMode('all');
                    selectArticle(node.articleId);
                  }}
                  style={{
                    textAlign: 'left',
                    padding: '12px 14px',
                    borderRadius: '8px',
                    border: isSelected ? '1.5px solid var(--color-accent)' : '1px solid var(--color-divider)',
                    background: isSelected ? 'var(--color-accent-100)' : 'var(--color-bg)',
                    color: 'var(--color-text)',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--color-accent)' }}>
                      STEP {node.step}
                    </span>
                    {idx < activeWorkflow.nodes.length - 1 && (
                      <span style={{ fontSize: '12px', color: 'var(--color-muted)' }}>→</span>
                    )}
                  </div>
                  <div style={{ fontWeight: 600, fontSize: '14px' }}>{node.title}</div>
                  <div style={{ fontSize: '12.5px', color: 'var(--color-muted)' }}>{node.sub}</div>
                </button>
              );
            })}
          </div>
        </Card>
      )}

      {/* Topic Category Cards */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
        gap: '12px',
        marginBottom: 'var(--space-4)',
      }}>
        {sectionStats.map((s) => {
          const isSelected = selectedSection === s.id;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => setSelectedSection(isSelected ? 'all' : s.id)}
              style={{
                textAlign: 'left',
                padding: '14px 16px',
                borderRadius: '8px',
                border: isSelected ? '1px solid var(--color-accent)' : '1px solid var(--color-divider)',
                background: isSelected ? 'var(--color-accent-100)' : 'var(--color-surface)',
                color: 'var(--color-text)',
                cursor: 'pointer',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                <strong style={{ fontSize: '14.5px' }}>{s.meta?.label ?? s.id}</strong>
                <Tag tone={isSelected ? 'accent' : 'neutral'}>{s.items.length}</Tag>
              </div>
              <div style={{ fontSize: '13px', color: 'var(--color-muted)', lineHeight: 1.4 }}>
                {s.meta?.desc}
              </div>
              {s.faqs > 0 && (
                <div style={{ fontSize: '12px', color: 'var(--color-accent)', marginTop: '6px', fontWeight: 600 }}>
                  {s.faqs} FAQs included
                </div>
              )}
            </button>
          );
        })}
      </div>

      {/* Two-Column Topic Reader */}
      <div className="hr-help-split">
        {/* Left: Topic List */}
        <Card style={{ padding: '12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 8px 10px' }}>
            <strong style={{ fontSize: '14px' }}>Topics ({filteredArticles.length})</strong>
            {selectedSection !== 'all' && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setSelectedSection('all')}
              >
                Show all
              </button>
            )}
          </div>
          {filteredArticles.length === 0 ? (
            <EmptyState title="No matching guides" />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              {filteredArticles.map((a) => {
                const isActive = activeArticle?.id === a.id;
                const faqCount = countFaqs(a.body);
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => selectArticle(a.id)}
                    style={{
                      textAlign: 'left',
                      padding: '10px 12px',
                      borderRadius: '6px',
                      border: 'none',
                      background: isActive ? 'var(--color-accent-100)' : 'transparent',
                      color: 'var(--color-text)',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ fontWeight: 600, fontSize: '14px', marginBottom: '2px' }}>{a.title}</div>
                    <div style={{ fontSize: '12.5px', color: 'var(--color-muted)', display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      <span>{SECTION_META[a.section]?.label ?? a.section}</span>
                      {countDiagrams(a.body) > 0 && <span>· Diagram</span>}
                      {hasSteps(a.body) && <span>· Know-How</span>}
                      {faqCount > 0 && <span>· {faqCount} FAQs</span>}
                      {a.origin === 'company' && <span>· Company Policy</span>}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </Card>

        {/* Right: Active Guide & FAQs */}
        <Card style={{ padding: '24px' }}>
          {activeArticle ? (
            <div className="hr-help-body" style={{ padding: 0 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap', marginBottom: '12px', paddingBottom: '12px', borderBottom: '1px solid var(--color-divider)' }}>
                <div>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '6px', flexWrap: 'wrap' }}>
                    <Tag tone="accent">{SECTION_META[activeArticle.section]?.label ?? activeArticle.section}</Tag>
                    {countDiagrams(activeArticle.body) > 0 && <Tag tone="neutral">Visual Diagram</Tag>}
                    {activeArticle.origin === 'company' && <Tag tone="outline">Company Policy</Tag>}
                    {countFaqs(activeArticle.body) > 0 && (
                      <Tag tone="neutral">{countFaqs(activeArticle.body)} FAQs</Tag>
                    )}
                  </div>
                  <h2 style={{ margin: 0, fontSize: '22px', fontWeight: 700 }}>{activeArticle.title}</h2>
                  <p style={{ margin: '6px 0 0 0', color: 'var(--color-muted)' }}>{activeArticle.summary}</p>
                </div>
                {quickTargetRoute && (
                  <Link to={quickTargetRoute} className="btn btn-secondary btn-sm">
                    Open Screen →
                  </Link>
                )}
              </div>
              <div>{renderMarkdown(activeArticle.body)}</div>
            </div>
          ) : (
            <EmptyState title="Select a topic to read its Know-Hows and FAQs" />
          )}
        </Card>
      </div>
    </Section>
  );
}
