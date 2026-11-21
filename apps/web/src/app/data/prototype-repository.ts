/** Purpose: Define the financial persistence port independently of its adapter. */
import type {
  PrototypeState,
  ExpenseInput,
  AllocationInput,
} from '../models/index';
export interface PrototypeRepository {
  /** Load persisted state. @returns Current state. */
  loadState(): Promise<PrototypeState>;
  /** Record an expense. @param input Expense command. @returns Persisted state. */
  recordExpense(input: ExpenseInput): Promise<PrototypeState>;
  /** Supplement the current budget. @param input Allocation command. @returns Persisted state. */
  allocateBudget(input: AllocationInput): Promise<PrototypeState>;
  /** Restore fixture. @returns Persisted fixture. */
  resetDemo(): Promise<PrototypeState>;
}
