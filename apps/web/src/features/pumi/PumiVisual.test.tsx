/**
 * Purpose: Verify each Pumi visual, its table of figures, its accessible summary and unknown kinds.
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ApiPumiVisualDto } from '../../app/adapters/http/pumi-api';
import { createPhase2Ledger } from '../../app/data/phase2-fixture';
import { PumiVisual } from './PumiVisual';
import {
  axisLabel,
  budgetState,
  compactFigure,
  layoutFlow,
} from './pumi-visual-scale';

let host: HTMLDivElement;
let root: Root;

beforeEach(
  /** Mount an empty host. @returns Nothing. */ () => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
  },
);
afterEach(
  /** Remove the host. @returns Nothing. */ () => {
    act(/** Unmounts the tree. @returns Nothing. */ () => root.unmount());
    host.remove();
  },
);

/** Renders one visual with the sample wallets.
 * @param visual Fields that differ from a plain VND visual.
 * @returns Nothing.
 */
function show(visual: Partial<ApiPumiVisualDto>): void {
  act(
    /** Renders the figure. @returns Nothing. */ () =>
      root.render(
        <PumiVisual
          ledger={createPhase2Ledger()}
          visual={{
            kind: 'bars',
            title: 'Chi theo mục',
            unit: 'vnd',
            items: [],
            ...visual,
          }}
        />,
      ),
  );
}

describe('Pumi visuals', /** Groups rendering checks. @returns Nothing. */ () => {
  it('shows a budget gauge with its state and the same figures in a table', /** Checks gauges. @returns Nothing. */ () => {
    show({
      kind: 'budget',
      items: [
        { label: 'Giải trí', value: 600_000, reference: 500_000 },
        { label: 'Ăn uống', value: 800_000, reference: 1_000_000 },
      ],
    });
    const [over, ok] = host.querySelectorAll('.pumi-visual-rows li');
    expect(over!.getAttribute('data-tone')).toBe('over');
    expect(over!.textContent).toContain('Đã vượt 100.000 ₫');
    expect(ok!.textContent).toContain('Còn 200.000 ₫');
    expect(host.querySelector('table')!.textContent).toContain(
      'Ăn uống1.000.000 ₫800.000 ₫',
    );
  });

  it('shows how far goals are without an overspent mark', /** Checks goal bars. @returns Nothing. */ () => {
    show({
      kind: 'goal',
      items: [
        { label: 'Xe máy', value: 1_200_000, reference: 1_000_000 },
        { label: 'Laptop', value: 300_000, reference: 1_000_000 },
        { label: 'Đà Lạt', value: 9, reference: 10, status: 'completed' },
      ],
    });
    const rows = [...host.querySelectorAll('.pumi-visual-rows li')].map(
      /** Reads one row. @param row Goal row. @returns Text. */ (row) =>
        row.textContent,
    );
    expect(rows[0]).toContain('Đã đủ tiền');
    expect(rows[1]).toContain('Còn thiếu 700.000 ₫');
    expect(rows[2]).toContain('Đã hoàn thành');
    expect(host.querySelector('.pumi-visual-track b')).toBeNull();
    expect(host.querySelector('thead')!.textContent).toContain('Mục tiêu');
  });

  it('draws a money flow whose label names every part', /** Checks the flow summary. @returns Nothing. */ () => {
    show({
      kind: 'flow',
      total: 1_000_000,
      items: [
        { label: 'Ăn uống', value: 400_000, walletId: 'purpose-food' },
        { label: 'Chưa chi', value: 600_000, status: 'left' },
      ],
    });
    expect(host.querySelector('svg')!.getAttribute('aria-label')).toBe(
      'Tổng thu 1.000.000 ₫ chia thành: Ăn uống 400.000 ₫, Chưa chi 600.000 ₫.',
    );
    expect(host.textContent).toContain('60%');
  });

  it('emphasises the highest column and states it', /** Checks columns. @returns Nothing. */ () => {
    show({
      kind: 'columns',
      items: [
        { label: '01/11/2026', value: 100 },
        { label: '02/11/2026', value: 0 },
        { label: '03/11/2026', value: 300 },
        { label: '04/11/2026', value: 300 },
      ],
    });
    expect(host.querySelectorAll('.pumi-visual-column')).toHaveLength(3);
    expect(host.querySelectorAll('[data-strong]')).toHaveLength(2);
    expect(host.querySelector('.pumi-visual-readout')!.textContent).toBe(
      'Cao nhất, 03/11/2026 và 04/11/2026: 300 ₫',
    );
  });

  it('draws the projection with its budget and first day over', /** Checks the projection. @returns Nothing. */ () => {
    show({
      kind: 'projection',
      total: 1_000_000,
      items: [
        { label: '01/11/2026', value: 200_000 },
        { label: '02/11/2026', value: 400_000 },
      ],
      projection: {
        from: '2026-11-01',
        today: '2026-11-02',
        until: '2026-11-30',
        value: 1_200_000,
        exceedOn: '2026-11-26',
      },
    });
    expect(host.textContent).toContain('Có thể vượt từ 26/11');
    expect(host.textContent).toContain('Dự kiến cuối kỳ 1,2tr');
  });

  it('pairs two ranges and shows both sides of a transfer', /** Checks pairs and the diagram. @returns Nothing. */ () => {
    show({
      kind: 'compare',
      valueLabel: 'Tháng này',
      referenceLabel: 'Tháng trước',
      items: [{ label: 'Tổng chi', value: 200, reference: 100 }],
    });
    expect(host.querySelector('.pumi-visual-legend')!.textContent).toBe(
      'Tháng trướcTháng này',
    );
    show({
      kind: 'transfer',
      total: 200,
      items: [
        { label: 'Chưa phân bổ', value: 500, reference: 300 },
        { label: 'Ăn uống', value: 100, reference: 300 },
      ],
    });
    expect(host.querySelector('.pumi-visual-transfer')!.textContent).toContain(
      'Đang còn 500 ₫Sau đó 300 ₫200 ₫',
    );
  });

  it('skips a kind it does not know and an empty visual', /** Checks forward compatibility. @returns Nothing. */ () => {
    show({ kind: 'radar', items: [{ label: 'A', value: 1 }] });
    expect(host.innerHTML).toBe('');
    show({ kind: 'bars' });
    expect(host.innerHTML).toBe('');
  });
});

describe('Pumi visual figures', /** Groups pure helpers. @returns Nothing. */ () => {
  it('shortens figures and dates', /** Checks axis text. @returns Nothing. */ () => {
    expect([300_000, 1_500_000, 2e9, 3].map(compactFigure)).toEqual([
      '300k',
      '1,5tr',
      '2 tỷ',
      '3',
    ]);
    expect(
      ['02/11/2026–08/11/2026', '11/2026', 'Thứ Ba', 'Chủ nhật'].map(axisLabel),
    ).toEqual(['02/11', 'T11/26', 'T. Ba', 'CN']);
  });

  it('keeps label rows apart and the income node full', /** Checks flow geometry. @returns Nothing. */ () => {
    const { bands } = layoutFlow(
      [
        { label: 'A', value: 98 },
        { label: 'B', value: 1 },
        { label: 'C', value: 1 },
      ],
      100,
      100,
      38,
    );
    expect(bands[2]!.rightTop - bands[1]!.rightTop).toBe(38);
    expect(bands[2]!.leftTop).toBe(99);
  });

  it('warns in words, not only by colour', /** Checks budget wording. @returns Nothing. */ () => {
    expect(
      budgetState({
        label: 'Ăn uống',
        value: 8,
        reference: 10,
        status: 'overspend',
      }).text,
    ).toBe('Còn 2 ₫, dễ vượt ngân sách');
  });
});
