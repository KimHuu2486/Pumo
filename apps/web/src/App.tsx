/** Render the initial Pumo screen while product requirements remain under review. */
import type { JSX } from 'react';

/** Render the product introduction. @returns The Pumo and Pumi introduction screen. */
export function App(): JSX.Element {
  return (
    <main className="mx-auto max-w-3xl px-8 py-20">
      <p className="text-sm font-semibold tracking-widest text-teal-700">
        CNTN2024 · NHÓM 9
      </p>
      <h1 className="mt-4 text-5xl font-bold">Pumo</h1>
      <p className="mt-6 text-lg text-slate-600">Trợ lý Pumi</p>
      <p className="mt-3 text-slate-600">
        Khung dự án đang được chuẩn bị. Phạm vi chức năng đang chờ nhóm phê
        duyệt.
      </p>
    </main>
  );
}
