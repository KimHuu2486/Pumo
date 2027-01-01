/** Purpose: Edit an expected schedule without recording any payment. */
import { TargetOptions } from '../../components/TargetOptions';
import { apiMode, PostWriteRefreshError } from '../../app/data/api-client';
import { getScenarioDate } from '../../app/domain/dates';
import { parseMoney } from '../../app/domain/money';
import { useState, type JSX, type FormEvent } from 'react';
import type { LedgerState, Schedule } from '../../app/models/index';
import { Icon } from '../../components/Button';
import { getWalletIconName } from '../../app/domain/wallet-appearance';
import { Modal } from '../../components/Modal';
import { Field } from '../../components/FormField';
import { SourceOptions } from '../wallets/TransactionFormCore';
interface Props {
  ledger: LedgerState;
  schedule?: Schedule;
  onClose: () => void;
  onSave: (schedule: Schedule) => Promise<void>;
}
/** Render a schedule editor. @param props Existing plan and save boundary. @returns Form dialog. */
export function ScheduleDialog({
  ledger,
  schedule,
  onClose,
  onSave,
}: Props): JSX.Element {
  const activeSources = ledger.sources.filter(
    /** Lists source wallets eligible for scheduling. @param source Source wallet. @returns Whether it is active. */ (
      source,
    ) => source.status === 'active',
  );
  const [draft, setDraft] = useState<Schedule>(
    schedule ?? {
      id: crypto.randomUUID(),
      name: '',
      kind: 'expense',
      amount: 0,
      sourceId: activeSources[0]?.id ?? '',
      targetType: apiMode ? 'none' : 'purpose',
      targetId: apiMode ? undefined : '',
      startDate: getScenarioDate(),
      nextDueDate: getScenarioDate(),
      unit: 'month',
      interval: 1,
      status: 'active',
    },
  );
  const [custom, setCustom] = useState(
    draft.interval !== 1 || draft.unit === 'year',
  );
  const [amount, setAmount] = useState(schedule?.amount.toString() ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  /** Persist the edited schedule after validation at the command boundary. @param event Submit event. @returns Completion. */
  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const targetId = draft.targetId || undefined;
      await onSave({
        ...draft,
        amount: parseMoney(amount),
        name: draft.name.trim(),
        targetType: targetId ? draft.targetType : 'none',
        targetId,
        nextDueDate: draft.startDate,
      });
      onClose();
    } catch (error) {
      if (error instanceof PostWriteRefreshError) {
        onClose();
        return;
      }
      setError(error instanceof Error ? error.message : 'Chưa lưu được lịch');
    } finally {
      setBusy(false);
    }
  }
  const activeCompatiblePurposes = ledger.purposes.filter(
    /** Select compatible active purposes. @param item Purpose. @returns Match flag. */ (
      item,
    ) => item.active && item.kind === draft.kind,
  );
  const showPausedTargetOption = Boolean(
    draft.targetType === 'purpose' &&
    draft.targetId &&
    !activeCompatiblePurposes.some(
      /** Checks whether the currently assigned purpose is active and compatible. @param item Purpose. @returns Match flag. */ (
        item,
      ) => item.id === draft.targetId,
    ),
  );
  const pausedSelectedPurpose = showPausedTargetOption
    ? ledger.purposes.find(
        /** Looks up metadata for the paused or missing purpose wallet. @param item Purpose. @returns Match flag. */ (
          item,
        ) => item.id === draft.targetId,
      )
    : undefined;
  const source = activeSources.find(
    /** Locate the chosen wallet. @param wallet Candidate source. @returns Selection flag. */ (
      wallet,
    ) => wallet.id === draft.sourceId,
  );
  const purpose = ledger.purposes.find(
    /** Locate the chosen purpose. @param wallet Candidate purpose. @returns Selection flag. */ (
      wallet,
    ) => wallet.id === draft.targetId,
  );
  return (
    <Modal
      protectDraft
      title={schedule ? 'Sửa lịch định kỳ' : 'Tạo lịch định kỳ'}
      onClose={onClose}
    >
      <form onSubmit={submit} className="phase2-form rc-form">
        <div className="phase2-fields">
          <Field label="Tên lịch" id="schedule-name">
            <input
              id="schedule-name"
              required
              maxLength={100}
              value={draft.name}
              onChange={
                /** Change name. @param event Input event. @returns No value. */ (
                  event,
                ) => setDraft({ ...draft, name: event.target.value })
              }
            />
          </Field>
          <div className="rc-kind" role="group" aria-label="Loại">
            {(['expense', 'income'] as const).map(
              /** Offer either money direction. @param nextKind New kind. @returns Choice. */ (
                nextKind,
              ) => (
                <button
                  key={nextKind}
                  type="button"
                  value={nextKind}
                  data-track-draft
                  aria-pressed={draft.kind === nextKind}
                  onClick={
                    /** Reset incompatible targets on change. @returns Nothing. */ () => {
                      if (nextKind === draft.kind) return;
                      const nextTargetType =
                        apiMode || nextKind === 'income' ? 'none' : 'purpose';
                      setDraft({
                        ...draft,
                        kind: nextKind,
                        targetType: nextTargetType,
                        targetId: nextTargetType === 'none' ? undefined : '',
                      });
                    }
                  }
                >
                  {nextKind === 'expense' ? 'Chi' : 'Thu'}
                </button>
              ),
            )}
          </div>
          <Field label="Số tiền dự kiến" id="schedule-amount">
            <div className="money-input">
              <input
                id="schedule-amount"
                type="text"
                inputMode="numeric"
                placeholder="Ví dụ: 50000"
                required
                value={amount}
                onChange={
                  /** Keep partial input until validation. @param event Amount edit. @returns Nothing. */ (
                    event,
                  ) => {
                    setAmount(event.target.value);
                    setError('');
                  }
                }
              />
              <span>₫</span>
            </div>
          </Field>
          <Field label="Ví nguồn dự kiến" id="schedule-source">
            <div className="rc-picker">
              <Icon name={source ? getWalletIconName(source) : 'wallet'} />
              <select
                id="schedule-source"
                name="sourceId"
                value={activeSources.length > 0 ? draft.sourceId : ''}
                onChange={
                  /** Change source. @param event Input event. @returns No value. */ (
                    event,
                  ) => setDraft({ ...draft, sourceId: event.target.value })
                }
              >
                {activeSources.length > 0 && (
                  <option value="">Chưa cài đặt</option>
                )}
                <SourceOptions
                  state={ledger}
                  sources={activeSources}
                  showBalance={false}
                />
              </select>
            </div>
          </Field>
          <Field label="Mục đích hoặc mục tiêu" id="schedule-target">
            <div className="rc-picker">
              <Icon
                name={
                  draft.targetType === 'goal'
                    ? 'target'
                    : purpose
                      ? getWalletIconName(purpose)
                      : 'layers'
                }
              />
              <select
                id="schedule-target"
                name="target"
                className="transaction-target"
                required={!apiMode && draft.kind === 'expense'}
                value={
                  draft.targetId ? `${draft.targetType}:${draft.targetId}` : ''
                }
                onChange={
                  /** Change expected target. @param event Input event. @returns No value. */ (
                    event,
                  ) => {
                    const [type, id] = event.target.value.split(':');
                    setDraft({
                      ...draft,
                      targetType: (type || 'none') as Schedule['targetType'],
                      targetId: id || undefined,
                    });
                  }
                }
              >
                <option value="">
                  {draft.kind === 'income'
                    ? 'Không chọn mục đích thu'
                    : 'Chọn mục đích hoặc mục tiêu'}
                </option>
                {showPausedTargetOption && (
                  <option value={`purpose:${draft.targetId}`} disabled>
                    {pausedSelectedPurpose?.name ?? 'Ví mục đích'} (đang tạm
                    ngưng)
                  </option>
                )}
                <TargetOptions
                  purposes={activeCompatiblePurposes}
                  goals={
                    draft.kind === 'expense'
                      ? ledger.goals.filter(
                          /** Select active goals. @param item Goal. @returns Match flag. */ (
                            item,
                          ) => item.status === 'active',
                        )
                      : []
                  }
                />
              </select>
            </div>
          </Field>

          <Field label="Ngày đến hạn đầu tiên" id="schedule-start">
            <input
              type="date"
              id="schedule-start"
              required
              value={draft.startDate}
              onChange={
                /** Change start. @param event Input event. @returns No value. */ (
                  event,
                ) => setDraft({ ...draft, startDate: event.target.value })
              }
            />
          </Field>
        </div>
        <div className="rc-presets" role="group" aria-label="Tần suất">
          {(['day', 'week', 'month', 'custom'] as const).map(
            /** Render common recurrence intervals. @param unit Preset key. @returns Choice. */ (
              unit,
            ) => (
              <button
                key={unit}
                type="button"
                data-track-draft
                aria-pressed={custom ? unit === 'custom' : draft.unit === unit}
                onClick={
                  /** Keep the current interval when switching to custom. @returns Nothing. */ () => {
                    setCustom(unit === 'custom');
                    if (unit !== 'custom')
                      setDraft({ ...draft, unit, interval: 1 });
                  }
                }
              >
                {
                  {
                    day: 'Hằng ngày',
                    week: 'Hằng tuần',
                    month: 'Hằng tháng',
                    custom: 'Tùy chỉnh',
                  }[unit]
                }
              </button>
            ),
          )}
        </div>
        {custom && (
          <div className="rc-custom">
            <Field label="Lặp mỗi" id="schedule-interval">
              <input
                type="number"
                id="schedule-interval"
                min={1}
                max={365}
                value={draft.interval}
                onChange={
                  /** Change step. @param event Input event. @returns No value. */ (
                    event,
                  ) =>
                    setDraft({ ...draft, interval: Number(event.target.value) })
                }
              />
            </Field>
            <Field label="Đơn vị" id="schedule-unit">
              <select
                id="schedule-unit"
                value={draft.unit}
                onChange={
                  /** Change unit. @param event Input event. @returns No value. */ (
                    event,
                  ) =>
                    setDraft({
                      ...draft,
                      unit: event.target.value as Schedule['unit'],
                    })
                }
              >
                <option value="day">Ngày</option>
                <option value="week">Tuần</option>
                <option value="month">Tháng</option>
                <option value="year">Năm</option>
              </select>
            </Field>
          </div>
        )}
        <p className="caption">Không tự trừ tiền khi đến hạn.</p>
        {error && (
          <p role="alert" className="field-error">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="button-secondary" onClick={onClose}>
            Hủy
          </button>
          <button className="button-primary" disabled={busy}>
            {busy ? 'Đang lưu…' : 'Lưu lịch'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
