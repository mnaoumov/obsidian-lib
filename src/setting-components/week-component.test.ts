// @vitest-environment jsdom

import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { WeekComponent } from './week-component.ts';

vi.mock('../css-class.ts', () => ({
  CssClass: {
    WeekComponent: 'week-component'
  }
}));

vi.mock('../plugin/plugin-context.ts', () => ({
  addPluginCssClasses: vi.fn()
}));

describe('WeekComponent', () => {
  function createComponent(): WeekComponent {
    const container = createDiv();
    return new WeekComponent(container);
  }

  it('should create with input type week', () => {
    const comp = createComponent();
    expect(comp.inputEl.type).toBe('week');
  });

  it('should convert string to IsoWeek', () => {
    const comp = createComponent();
    const result = comp.valueFromString('2024-W01');
    expect(result.year).toBe(2024);
    expect(result.weekNumber).toBe(1);
  });

  it('should throw for invalid week string', () => {
    const comp = createComponent();
    expect(() => comp.valueFromString('invalid')).toThrow('Invalid week');
  });

  it('should convert IsoWeek to string', () => {
    const comp = createComponent();
    const result = comp.valueToString({ weekNumber: 1, year: 2024 });
    expect(result).toBe('2024-W01');
  });

  it('should round-trip week value', () => {
    const comp = createComponent();
    const value = { weekNumber: 52, year: 2024 };
    comp.setValue(value);
    const result = comp.getValue();
    expect(result.weekNumber).toBe(52);
    expect(result.year).toBe(2024);
  });

  // The ISO year of a week differs from the calendar year of some of its days, and the week used to be built
  // from today's date. So a week around New Year came back in another year, and any week did on some days.
  it.each(['2026-12-31', '2027-01-01', '2026-06-15'])('should round-trip the weeks around New Year when today is %s', (today) => {
    vi.useFakeTimers({ now: new Date(`${today}T12:00:00`) });
    try {
      const comp = createComponent();
      for (const week of ['2024-W52', '2025-W01', '2026-W01', '2026-W53', '2027-W01']) {
        expect(comp.valueToString(comp.valueFromString(week))).toBe(week);
      }

      expect(comp.valueFromString('2026-W01')).toEqual({ weekNumber: 1, year: 2026 });
      expect(comp.valueToString({ weekNumber: 52, year: 2024 })).toBe('2024-W52');
    } finally {
      vi.useRealTimers();
    }
  });
});
