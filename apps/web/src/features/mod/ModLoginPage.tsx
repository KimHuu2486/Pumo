/** Purpose: Provide a separate role-checked local moderator login entrypoint. */
import type { JSX } from 'react';
import type { AccountDispatch } from '../../app/domain/phase2-accounts';
import { Phase2LoginPage } from '../auth/Phase2LoginPage';
interface ModLoginPageProps {
  dispatch: AccountDispatch;
  onAuthenticated?: () => void;
}
/** Render moderator authentication without registration or Google login. @param props Dispatcher and success navigation. @returns Mod login. */
export function ModLoginPage(props: ModLoginPageProps): JSX.Element {
  return <Phase2LoginPage {...props} portal="mod" />;
}
