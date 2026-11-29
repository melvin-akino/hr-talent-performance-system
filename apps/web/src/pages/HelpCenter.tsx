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

export default function HelpCenter() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [query, setQuery] = useState('');
  const [selectedSection, setSelectedSection] = useState<string>('all');
  const [filterMode, setFilterMode] = useState<'all' | 'steps' | 'faq' | 'company'>('all');

  const me = useQuery({ queryKey: ['me'], queryFn: () => api<Employee>('/employees/me') });
  const company = useQuery({
    queryKey: ['help-articles'],
    queryFn: () => api<CompanyArticle[]>('/help-articles'),
    retry: false,
  });

  const roles = me.data?.roles ?? ['employee'];
  const features = me.data?.features;

  const visibleArticles = useMemo<HelpArticle[]>(() => {
    const product = articlesFor(ALL, roles, features);
    const comp = company.data ? articlesFor(fromCompany(company.data), roles, features) : [];
    return [...product, ...comp];
  }, [roles, features, company.data]);

  const filteredArticles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return visibleArticles.filter((a) => {
      if (selectedSection !== 'all' && a.section !== selectedSection) return false;
      if (filterMode === 'steps' && !hasSteps(a.body)) return false;
      if (filterMode === 'faq' && countFaqs(a.body) === 0) return false;
      if (filterMode === 'company' && a.origin !== 'company') return false;
      if (!q) return true;
      return [a.title, a.summary, a.body, ...a.keywords].join(' ').toLowerCase().includes(q);
    });
  }, [visibleArticles, selectedSection, filterMode, query]);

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

  return (
    <Section>
      <PageHead title="Help Center, Know-Hows & FAQs">
        <Tag tone="accent">{visibleArticles.length} Guides</Tag>
        <Tag tone="neutral">{totalFaqs} FAQs</Tag>
      </PageHead>

      {/* Search & Filter Hero */}
      <Card elevated style={{ marginBottom: 'var(--space-4)', padding: '20px' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 600 }}>
              How can we help you today?
            </h2>
            <p style={{ margin: '4px 0 0 0', fontSize: '14.5px', color: 'var(--color-muted)' }}>
              Search step-by-step know-hows, DOLE/BIR compliance guides, and frequently asked questions tailored to your enabled modules.
            </p>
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
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'minmax(260px, 340px) minmax(0, 1fr)',
        gap: '16px',
        alignItems: 'start',
      }}>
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
