import { describe, expect, it } from 'vitest';
import { NAV, navItem, sidebarFor, TAB_GROUPS } from '../src/components/nav';

const all = NAV.flatMap((g) => g.items);

describe('sidebar', () => {
  it('names a handful of jobs; every other page is a tab of one of them', () => {
    const entries = sidebarFor('security', false).flatMap((g) => g.items).filter((i) => !i.tabOf);
    expect(entries.map((i) => i.job ?? i.label)).toEqual(['Overview', 'Capture', 'Attack surface', 'Access & roles', 'Test cards', 'Workflows', 'Results', 'Test queue', 'Findings', 'Report', 'Rules & tools', 'Settings', 'Help']);
    for (const i of all.filter((x) => x.tabOf)) expect(navItem(i.tabOf!)?.tabOf, `${i.to} is a tab of a top entry`).toBeUndefined();
  });

  it('gives each page one name, used by the sidebar and the tabs alike', () => {
    const labels = all.map((i) => i.label);
    expect(new Set(labels).size).toBe(labels.length);
    for (const g of TAB_GROUPS) for (const t of g) expect(t.label).toBe(navItem(t.to)!.label);
    // A page drawn inside another (the Map's tree) is not also a tab.
    expect(TAB_GROUPS.flat().some((t) => t.to === 'surface')).toBe(false);
  });

  it('never names an entry after its own group', () => {
    for (const g of sidebarFor('security', false)) for (const i of g.items.filter((x) => !x.tabOf)) expect((i.job ?? i.label).toLowerCase(), `${g.group} / ${i.job ?? i.label}`).not.toBe(g.group.toLowerCase());
  });

  it('shows the lab pages only in a lab', () => {
    const pages = (lab: boolean) => sidebarFor('security', lab).flatMap((g) => g.items).map((i) => i.to);
    expect(pages(false)).not.toContain('missions');
    expect(pages(true)).toEqual(expect.arrayContaining(['missions', 'scorecard']));
  });

  it('keeps the short QA day for QA programs', () => {
    const [qa] = sidebarFor('qa', false);
    expect(qa!.items.map((i) => i.label)).toEqual(['Overview', 'Import', 'Requests', 'Endpoints to test', 'Test cases', 'Coverage by role', 'Defects', 'Report']);
    expect(qa!.items.every((i) => !i.tabOf && !i.job)).toBe(true);
  });
});
