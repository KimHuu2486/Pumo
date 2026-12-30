/** Purpose: Edit an expected schedule without recording any payment. */
import { apiMode, PostWriteRefreshError } from '../../app/data/api-client';
import { getScenarioDate } from '../../app/domain/dates';
import {
  parseMoney,
  MAX_API_MONEY_VND,
  MAX_SANDBOX_MONEY_VND,
} from '../../app/domain/money';
import { useState, type JSX, type FormEvent } from 'react';
import type { LedgerState, Schedule } from '../../app/models/index';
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
  return (
    <Modal
      protectDraft
      title={schedule ? 'Sửa lịch định kỳ' : 'Tạo lịch định kỳ'}
      onClose={onClose}
    >
      <form onSubmit={submit} className="phase2-form">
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
        <div className="phase2-fields">
          <Field label="Loại" id="schedule-kind">
            <select
              id="schedule-kind"
              value={draft.kind}
              onChange={
                /** Change expected type. @param event Input event. @returns No value. */ (
                  event,
                ) => {
                  const nextKind = event.target.value as Schedule['kind'];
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
              <option value="expense">Chi</option>
              <option value="income">Thu</option>
            </select>
          </Field>
          <Field label="Số tiền dự kiến" id="schedule-amount">
            <div className="money-input">
              <input
                id="schedule-amount"
                type="number"
                inputMode="numeric"
                min={1}
                max={apiMode ? MAX_API_MONEY_VND : MAX_SANDBOX_MONEY_VND}
                step={1}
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
            <select
              id="schedule-source"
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
          </Field>
          <Field label="Mục đích hoặc mục tiêu" id="schedule-target">
            <select
              id="schedule-target"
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
              {activeCompatiblePurposes.map(
                /** Render purpose. @param item Purpose. @returns Option. */ (
                  item,
                ) => (
                  <option key={item.id} value={`purpose:${item.id}`}>
                    {item.name}
                  </option>
                ),
              )}
              {draft.kind === 'expense' &&
                ledger.goals
                  .filter(
                    /** Select active goals. @param item Goal. @returns Match flag. */ (
                      item,
                    ) => item.status === 'active',
                  )
                  .map(
                    /** Render goal. @param item Goal. @returns Option. */ (
                      item,
                    ) => (
                      <option key={item.id} value={`goal:${item.id}`}>
                        Mục tiêu: {item.name}
                      </option>
                    ),
                  )}
            </select>
          </Field>
          <div className="schedule-recurrence-row">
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
        </div>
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
