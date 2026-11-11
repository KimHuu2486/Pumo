# Kế hoạch triển khai frontend prototype Pumo

## Mục tiêu và giới hạn

Thực hiện [spec frontend prototype](frontend-prototype-spec.md) đã được duyệt trên nhánh `feat/VN-26-front-end-demo`. Đợt chỉnh UI phạm vi 1 được duyệt local; giữ nguyên staging, không thực hiện Git writes hoặc deploy. Duyệt bố cục ở zoom 100%, ẩn công cụ khỏi UI mặc định và dùng biểu đồ ngày cho đủ tháng 11. Không tạo spec/plan khác.

Luồng demo là đăng nhập → Tổng quan → bổ sung ngân sách Ăn uống → ghi chi với xem trước ngay trong form → lịch sử → số dư/ngân sách/báo cáo → reload → reset. Plan mô tả công việc triển khai phạm vi 1; người dùng duyệt UI qua link Pages trước khi quyết định mở rộng 45 Use Case.

Phạm vi triển khai được duyệt theo allowlist dưới đây, bao gồm asset Version 2 và font Inter web kèm license. Thực hiện trong nhánh đã chỉ định, bảo toàn thay đổi hiện có. Cài dependency/tool, stage, commit, push, merge và publish áp dụng quyền riêng; xác nhận người phụ trách trước khi ghi AI Log.

## Hiện trạng đã xác minh

| Thành phần                     | Bằng chứng và hệ quả                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace                      | `/home/kimhuu/source/Pumo` resolve tới `/data/Projects/Pumo`; dùng cùng repository, không cần tạo bản sao                                                                                                                                                                                                                                                                                       |
| Git local                      | Nhánh triển khai được chỉ định là `feat/VN-26-front-end-demo`. Kiểm tra lại branch và working tree trước khi sửa, giữ nguyên thay đổi người dùng và staging hiện có. Việc triển khai trong nhánh này đã được duyệt; tạo/chuyển nhánh, commit, push hoặc merge cần quyền riêng.                                                                                                                  |
| GitHub                         | `get_repo` xác nhận `KimHuu2486/Pumo`, private, default branch `main`; connector có quyền admin/maintain. Quyền truy cập không thay cho sự cho phép chỉnh repository/publish                                                                                                                                                                                                                    |
| AGENTS                         | Không tìm thấy `AGENTS.md` trong cây workspace hoặc các đường dẫn cha đã kiểm tra. Áp dụng đầy đủ hướng dẫn ANALYSIS/IMPLEMENTATION và approval gate người dùng cung cấp                                                                                                                                                                                                                        |
| Nguồn nghiệp vụ                | Đã đọc `submissions/template1/9/report.md`, danh mục 45 Use Case và chi tiết liên quan. Đây là bản sinh bị ignore; trích dẫn bền vững tới nguồn `docs/template1-analysis/`, không sửa bản sinh                                                                                                                                                                                                  |
| Frontend                       | [App.tsx](../../apps/web/src/App.tsx) chỉ là trang giới thiệu; [main.tsx](../../apps/web/src/main.tsx) mount trong StrictMode; [styles.css](../../apps/web/src/styles.css) import Tailwind và dùng system-ui. Chưa có route, store, form nghiệp vụ hoặc UI kit web                                                                                                                              |
| Dependency khai báo và hiện có | React/React DOM 19.3.1, Vite 8.3.5, TypeScript 6.0.3, Tailwind/@tailwindcss/vite 4.3.3; shared có Zod 4.6.7. Không có router, state library, chart/icon library hoặc React Testing Library                                                                                                                                                                                                      |
| Shared                         | [index.ts](../../packages/shared/src/index.ts) chỉ export health schema/type; package export trỏ `dist/index.js` và `.d.ts`. Phải build shared trước khi web dùng export mới; giữ health contract/test                                                                                                                                                                                          |
| Backend                        | [Program.cs](../../apps/api/Program.cs) chỉ có `/health`; [PumoDbContext.cs](../../apps/api/Data/PumoDbContext.cs) rỗng, đăng ký provider khi có connection string. Chưa có API nghiệp vụ; không kiểm tra/in giá trị secret hoặc kết nối database                                                                                                                                               |
| Build                          | Root [package.json](../../package.json) build shared → API → web; `typecheck` cũng build shared trước. Pages chỉ cần build shared/web, còn kiểm tra toàn repo vẫn theo CONTRIBUTING                                                                                                                                                                                                             |
| Vitest                         | [vitest.config.ts](../../vitest.config.ts) dùng Node, chỉ include `apps/**/*.test.ts`, `packages/**/*.test.ts`; chưa chạy test component `.test.tsx`/DOM. Đặt unit domain/repository `.test.ts`, UI dùng Playwright để không thêm test dependency                                                                                                                                               |
| Playwright                     | [playwright.config.ts](../../playwright.config.ts) chạy web Vite dev ở 4173, baseURL root; chưa kiểm tra build preview với `/Pumo/`, chưa chia desktop/mobile/browser project                                                                                                                                                                                                                   |
| Smoke hiện có                  | [smoke.spec.ts](../../tests/e2e/smoke.spec.ts) chỉ assert heading Pumo và text Trợ lý Pumi. Cần thay assertion theo màn đăng nhập/luồng prototype, không giữ copy scaffold chỉ để test qua                                                                                                                                                                                                      |
| CI ứng dụng                    | [ci.yml](../../.github/workflows/ci.yml) chạy push/PR, Node 24, pnpm 12.14.0, .NET 10; lint/typecheck/test/build/format, API test, cài Chromium rồi e2e                                                                                                                                                                                                                                         |
| CI tài liệu                    | [docs-check.yml](../../.github/workflows/docs-check.yml) có Node/Python/Pandoc, docs:check và test:python; [build-reports.yml](../../.github/workflows/build-reports.yml) chỉ build report thủ công, không phải workflow deploy web                                                                                                                                                             |
| Công cụ local                  | Node 24.22.2; node_modules có các phiên bản chính nêu trên. `pnpm` và `pandoc` chưa có trong PATH shell khảo sát; repo có Pandoc portable tại `.tools/pandoc/bin/pandoc` được checker tài liệu sử dụng. Chưa xác minh executable pnpm ở vị trí khác. Không tìm thấy cache browser Playwright ở đường dẫn mặc định của tài khoản. Không suy ra đã sẵn sàng chạy test/e2e từ việc có node_modules |
| UI/asset                       | Figwright hoạt động với đúng file/page Version 2. Chưa có asset/font web tương ứng trong `apps/web`; Inter chưa tìm được qua truy vấn font local. Không có component/icon mapping web để tái sử dụng ngoài App scaffold; token mapping tìm được CSS report không phù hợp frontend                                                                                                               |

Không chạy build/typecheck/Vitest/Playwright ở giai đoạn khảo sát vì có thể tạo dist/cache/test-results. Các check nguồn và checker tài liệu chỉ được chạy sau khi xác minh không ghi persistent state; kết quả thực tế của lượt tài liệu được bàn giao riêng, không dùng làm kết quả frontend.

## Quy ước bắt buộc

| Nguồn                                                                  | Quy tắc phải giữ khi triển khai                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [CONTRIBUTING.md](../../CONTRIBUTING.md)                               | Phạm vi nhỏ, Issue/branch theo quy trình đã cấp quyền; lint, typecheck, test, build, docs:check; giao diện phải test:e2e; cập nhật tài liệu và AI Log liên quan; đọc diff trước review                                                                                                            |
| [code-style.md](../guides/code-style.md)                               | TypeScript frontend; nghiệp vụ tách React; schema web trong shared; mỗi file code có header trách nhiệm; mọi hàm/component/hook/test có mô tả input/output và ngoại lệ đáng chú ý                                                                                                                 |
| [naming-convention.md](../guides/naming-convention.md)                 | Folder/Markdown kebab-case; component/type PascalCase, function/variable camelCase, constant toàn cục bất biến UPPER_SNAKE_CASE, hook `use…`, test `.test.ts`/`.spec.ts`. Giữ entrypoint App/main hiện có; file component mới dùng PascalCase, file module khác kebab-case                        |
| [documentation-style.md](../guides/documentation-style.md)             | Tiếng Việt ngắn gọn, identifier giữ tiếng Anh, link tương đối tới đích thật; không sửa report sinh ra, không ghi kết quả chưa chạy. Mỗi tài liệu một H1, heading không bỏ cấp                                                                                                                     |
| [testing-guide.md](../guides/testing-guide.md)                         | Unit/integration cho logic/contract, Playwright cho luồng browser; fixture không là kết quả. Ghi môi trường, dữ liệu, actual result, bằng chứng; chưa chạy ghi chưa thực hiện                                                                                                                     |
| [tsconfig.base.json](../../tsconfig.base.json)                         | `strict: true`, `noUncheckedIndexedAccess: true`, `verbatimModuleSyntax: true`, casing thống nhất; không tắt strict, không dùng non-null assertion để né lỗi dữ liệu                                                                                                                              |
| [web tsconfig](../../apps/web/tsconfig.json)                           | ESNext/Bundler, react-jsx, DOM, noEmit; `import type` với type thuần. Không dùng path alias khi chưa có cấu hình tương ứng                                                                                                                                                                        |
| [shared tsconfig](../../packages/shared/tsconfig.json)                 | NodeNext, phát declaration vào dist. Relative import/export của shared dùng extension `.js`, giữ cách health contract đang làm                                                                                                                                                                    |
| [eslint.config.mjs](../../eslint.config.mjs)                           | Recommended TypeScript và React Hooks/React Refresh áp dụng toàn bộ TS/TSX trong `apps/web/src`; hook không gọi có điều kiện, dependency effect đúng, cleanup listener đúng, không side effect ghi fixture trong render; `.tsx` provider/component chỉ export component để tránh xung đột Refresh |
| [.prettierrc](../../.prettierrc), [.editorconfig](../../.editorconfig) | Single quote, trailing comma all; UTF-8/LF, 2 spaces cho TS/TSX/CSS/JSON/YAML/Markdown, newline cuối. Không format hàng loạt file ngoài phạm vi                                                                                                                                                   |
| [checker AST](../../scripts/check-documentation.mjs)                   | Header JSDoc đầu file JS/TS tự viết; kiểm tra FunctionDeclaration, FunctionExpression, ArrowFunction, MethodDeclaration; yêu cầu `@returns`/`@return`, `@param` cho tên tham số identifier                                                                                                        |
| [checker Python](../../scripts/check-documentation.py)                 | Mọi file/hàm Python tự viết có docstring theo quy tắc; không cần sửa Python để làm prototype                                                                                                                                                                                                      |

Checker AST không miễn arrow callback trong JSX, `.map`, reducer, effect, Promise hoặc test. Ưu tiên handler/callback có tên và JSDoc ở đúng owner, truyền tham chiếu thay vì inline arrow không có mô tả. Với props/context destructuring vẫn mô tả object và các input dù checker chỉ dò identifier. Hàm test/fixture/hook handler, mock storage và callback Playwright cũng phải có JSDoc; `void`/`Promise<void>` ghi rõ không trả dữ liệu. Không sửa checker/ESLint để hợp thức hóa code mới. CSS dùng comment trách nhiệm phù hợp định dạng; JSON/YAML/Markdown và dữ liệu thuần được miễn comment không hợp lệ theo code style.

Tên file Prettier được kiểm tra lại trước khi tạo link/check; không thêm cấu hình format/naming mới chỉ phục vụ prototype.

## Phương án kiến trúc

| Phương án                                         | Cơ chế                                                                                                                   | Lợi ích                                                                                                      | Chi phí/rủi ro                                                                                               |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| A — Feature UI, domain thuần và repository cục bộ | Shared schema; hàm domain tính toán/command; adapter localStorage; React context/provider điều phối, hash route đơn giản | Dùng dependency hiện có, một nguồn dữ liệu, test logic ở Node, thay adapter khi có API; phạm vi vừa kịch bản | Phải quy định rõ thao tác nguyên khối trong một tab, phiên local và giới hạn nhiều tab                       |
| B — Thêm router/store/query library               | Route/state/server cache qua package chuyên dụng, vẫn có domain và adapter                                               | Có sẵn công cụ cho nested route, cache và ứng dụng lớn                                                       | Cần cài/duyệt dependency; server cache chưa có API để sử dụng; tăng cấu hình và bề mặt bảo trì cho sáu route |

**Phương án A đã được duyệt.** Bộ route và command nhỏ, repo chưa có UI architecture phải tương thích; context và một repository đủ phục vụ toàn bộ người dùng demo. Không đưa generic event bus, repository CRUD dùng chung, engine ngân sách tự động hoặc framework validation tự tạo vào phạm vi.

### Trách nhiệm và luồng dữ liệu

| Phần                                               | Trách nhiệm và nơi dùng                                                                                                                                                                                  |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared/src/prototype.ts`                 | Zod schema và type cho snapshot, hồ sơ, kỳ, nguồn, mục đích, giao dịch, phân bổ, input command và mã lỗi; web repository/domain và contract test cùng dùng                                               |
| `app/domain/prototype-commands.ts`                 | Kiểm tra command trên snapshot mới nhất, apply phân bổ/chi thành candidate snapshot; operation ID và tính toàn vẹn; không React/DOM/storage                                                              |
| `app/domain/prototype-selectors.ts`                | Tính số dư, ngân sách, tiền dành/chưa phân bổ, lịch sử và báo cáo; Tổng quan, Ví, Kế hoạch, Báo cáo cùng dùng                                                                                            |
| `app/domain/money.ts`, `dates.ts`                  | Parse/format VND và ngày địa phương; form, domain, filter/report cùng dùng; không đặt locale parsing trong component                                                                                     |
| `app/data/demo-fixture.ts`                         | Factory tạo bản fixture mới với ID, ngày và opening balance của spec; bootstrap, reset và test dùng cùng dữ liệu xác định                                                                                |
| `app/data/prototype-repository.ts`                 | Port thao tác nghiệp vụ: `loadState`, `allocateBudget`, `recordExpense`, `resetDemo`; nhận command có operation ID/revision và trả snapshot hợp lệ hoặc lỗi có mã. Không để component ghi snapshot tùy ý |
| `app/data/local-prototype-repository.ts`           | Adapter nhận storage qua constructor/factory, load/parse/validate, tuần tự command trong một tab, ghi một key rồi trả state; test thay storage bằng fake/injected failure                                |
| `app/data/demo-session.ts`                         | Validate cặp tài khoản demo và marker phiên, login/logout riêng; không xử lý mật khẩu thật hoặc token server                                                                                             |
| `app/PrototypeProvider.tsx`                        | Khởi tạo store, gọi repository, công bố snapshot/status/mutation, xử lý storage event; chỉ xuất component                                                                                                |
| `app/prototype-context.ts`, `app/use-prototype.ts` | Định nghĩa context/contract và hook đọc state/actions; tách export để React Refresh phù hợp                                                                                                              |
| `app/hash-router.ts`, `app/use-hash-route.ts`      | Parse allowlist route/query và hook subscribe hashchange có cleanup; AppShell và page sử dụng, không thêm router package                                                                                 |
| `components/`                                      | Button, FormField, Modal, AppShell chia sẻ visual contract/keyboard; không chứa logic số dư hoặc lưu storage                                                                                             |
| `features/`                                        | Mỗi màn/form giữ draft và trình bày; gọi action, hiển thị lỗi; không copy selectors hoặc đọc localStorage trực tiếp                                                                                      |

Luồng ghi: form → action trong provider → repository đọc state hiện tại → domain tạo candidate đã validate → adapter ghi snapshot → provider công bố → selectors của các màn tính lại. Xem trước trong form chỉ gọi tính toán, sổ giao dịch giữ nguyên đến khi Lưu khoản chi thành công. Lỗi trả về có mã phân biệt `validation`, `insufficient-funds`, `insufficient-unallocated`, `storage-unavailable`, `invalid-state`, `unsupported-version`, `stale-state`, `operation-conflict`; UI map thành tiếng Việt theo spec.

Snapshot có revision để phát hiện state cũ, operation ID nằm trên bản ghi giao dịch/phân bổ để khôi phục kết quả đã lưu. Retry thao tác thành công trả bản ghi đã có cùng snapshot mới nhất, không công bố snapshot cũ làm mất các thay đổi sau đó. ID mới của thao tác lấy qua factory được inject khi test; fixture không sinh ID/ngày ngẫu nhiên. Mọi giá trị tiền là số nguyên an toàn, kiểm tra phép cộng và số dư âm. Không lưu các tổng dẫn xuất vào từng feature.

Provider bootstrap phải chịu được StrictMode chạy lifecycle lại: không thêm giao dịch hoặc reset fixture khi remount; listener/hash subscription được cleanup. Khởi tạo storage nằm ở adapter, chỉ tạo fixture khi key vắng, không khi key hỏng. Snapshot Nov 6 hợp lệ chỉ nâng đồng hồ sang Nov 30, không thay giao dịch cũ; kiểm tra schema trước và persist nguyên khối, giữ revision/operation ID. Fixture 10 giao dịch chỉ dùng khi khởi tạo mới/reset được xác nhận. UI state lỗi tải riêng với state thành công, không dựng empty state từ lỗi storage.

## File dự kiến tạo hoặc sửa

Bảng dưới là allowlist đã được duyệt cho phạm vi 1. Đường dẫn chưa tồn tại mô tả file sẽ tạo theo trách nhiệm tương ứng. Phát hiện ngoài allowlist cần được nêu rõ trước khi mở rộng phạm vi.

| Nhóm                                                   | File dự kiến                                                                                                                                                                                   | Phạm vi/lý do                                                                                                                                       |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shared — tạo                                           | `packages/shared/src/prototype.ts`, `prototype.test.ts`                                                                                                                                        | Schema/type/contract test của demo, gồm quan hệ ID, version, số nguyên và command                                                                   |
| Shared — sửa                                           | `packages/shared/src/index.ts`                                                                                                                                                                 | Export schema/type mới, giữ nguyên health contract và `index.test.ts`                                                                               |
| Domain — tạo                                           | `apps/web/src/app/domain/money.ts`, `dates.ts`, `prototype-commands.ts`, `prototype-selectors.ts`                                                                                              | Nghiệp vụ và helper dùng chung, không React                                                                                                         |
| Unit domain — tạo                                      | Cùng thư mục: `money.test.ts`, `dates.test.ts`, `prototype-commands.test.ts`, `prototype-selectors.test.ts`                                                                                    | Validation, invariant, số liệu cả hai bộ demo, chuỗi từng ngày và edge cases                                                                        |
| Data — tạo                                             | `apps/web/src/app/data/demo-fixture.ts`, `prototype-repository.ts`, `local-prototype-repository.ts`, `demo-session.ts`                                                                         | Fixture, port, adapter storage và phiên demo                                                                                                        |
| Unit data — tạo                                        | `apps/web/src/app/data/local-prototype-repository.test.ts`, `demo-session.test.ts`                                                                                                             | Persist trước publish, lỗi/parse/version, retry operation, reset/key isolation và login/logout                                                      |
| App — tạo                                              | `apps/web/src/app/PrototypeProvider.tsx`, `prototype-context.ts`, `use-prototype.ts`, `hash-router.ts`, `hash-router.test.ts`, `use-hash-route.ts`                                             | State/action dùng chung, routing hash/query, Refresh và listener lifecycle                                                                          |
| UI chung — tạo                                         | `apps/web/src/components/AppShell.tsx`, `Button.tsx`, `FormField.tsx`, `Modal.tsx`                                                                                                             | Header/sidebar/menu, control đúng vai trò, modal/focus/keyboard, reset confirmation. Không tạo design system tổng quát chưa có nơi dùng             |
| Auth/overview — tạo                                    | `apps/web/src/features/auth/LoginPage.tsx`, `apps/web/src/features/overview/OverviewPage.tsx`                                                                                                  | Đăng nhập input thật, overview và entrypoint ghi chi/phân bổ                                                                                        |
| Ví — tạo                                               | `apps/web/src/features/wallets/WalletsPage.tsx`, `TransactionHistory.tsx`, `TransactionFilters.tsx`, `TransactionDetails.tsx`, `ExpenseDialog.tsx`                                             | Hai tab nguồn/lịch sử, filter/query, chi tiết, form và xem trước cùng một draft                                                                     |
| Ngân sách — tạo                                        | `apps/web/src/features/budgets/BudgetsPage.tsx`, `AllocationDialog.tsx`                                                                                                                        | Hiển thị ngân sách và form cấp thêm cho Ăn uống                                                                                                     |
| Báo cáo — tạo                                          | `apps/web/src/features/reports/ReportsPage.tsx`, `ReportRangeDialog.tsx`, `CashflowChart.tsx`, `monotone-path.ts`, `monotone-path.test.ts`, `ExpenseBreakdown.tsx`                             | Khoảng ngày, tổng hợp, SVG và drill-down. CashflowChart dùng lại tại Tổng quan                                                                      |
| Entry/style — sửa                                      | `apps/web/src/App.tsx`, `styles.css`, `features/README.md`                                                                                                                                     | Thay scaffold bằng route/provider; token CSS theo vai trò Version 2, font và responsive; README feature phản ánh cấu trúc thực sau duyệt            |
| Vite — sửa                                             | `apps/web/vite.config.ts`                                                                                                                                                                      | Base `/Pumo/`; giữ plugin React/Tailwind                                                                                                            |
| Web package — sửa                                      | `apps/web/package.json`                                                                                                                                                                        | Thêm script preview phục vụ e2e build tĩnh; giữ dependency/version hiện có                                                                          |
| Asset — tạo                                            | `apps/web/src/assets/pumo-logo.svg`, `pumi-login.png`, `pumi-card.png`, `avatar.png`; `apps/web/src/assets/icons/*.svg`                                                                        | Chỉ export những node được dùng từ UI gốc; tên icon kebab-case, dùng img/SVG URL theo Vite, không cần SVGR                                          |
| Font — tạo                                             | `apps/web/src/assets/fonts/inter-latin-vietnamese.woff2`, `OFL.txt`                                                                                                                            | Nguồn Inter chính thức, glyph tiếng Việt, weight 400/500/600; tên file là đích dự kiến, phải xác minh file thực/axis/license trước khi đưa vào repo |
| E2E — sửa/tạo                                          | Sửa `tests/e2e/smoke.spec.ts`; tạo `prototype.spec.ts`, `validation.spec.ts`, `persistence.spec.ts`, `responsive.spec.ts`, `visual.spec.ts`, `ui-revision.spec.ts`, `chart-refinement.spec.ts` | Luồng chuẩn/input khác, boundary, reload/reset/save error, layout và screenshot; helper có JSDoc đặt trong `tests/e2e/prototype-helpers.ts`         |
| Test config — sửa                                      | `playwright.config.ts`                                                                                                                                                                         | Dùng preview của build thật dưới `/Pumo/`, project desktop/mobile Chromium; Firefox/WebKit khi browser đã được duyệt cài                            |
| CI — sửa                                               | `.github/workflows/ci.yml`                                                                                                                                                                     | E2E dùng build đã có, kiểm tra base; giữ lint/typecheck/test/build/format/API test, mở rộng browser chỉ sau duyệt môi trường                        |
| Deploy — tạo                                           | `.github/workflows/deploy-web.yml`                                                                                                                                                             | Build shared/web, checks liên quan và deploy Pages từ `main` với environment/quyền tách job                                                         |
| Hướng dẫn — sửa                                        | `README.md`, `docs/guides/testing-guide.md`                                                                                                                                                    | Cách mở demo, tài khoản giả, reset, preview `/Pumo/`, giới hạn và cách lưu bằng chứng; không ghi log triển khai vào docs lâu dài                    |
| Khai báo theo CONTRIBUTING — cần xác nhận người sở hữu | AI Log đúng đợt tại `docs/ai-logs/template1/<studentId>/AIlog.md`                                                                                                                              | Chỉ cập nhật sau khi xác nhận thành viên chịu trách nhiệm, giữ thông tin thực. Không tự suy từ tên người dùng demo thành người ký AI Log            |

Không dự kiến sửa `tsconfig.base.json`, `eslint.config.mjs`, `vitest.config.ts`, checker documentation, root dependency/lockfile, API/database hoặc nguồn nghiệp vụ report. Nếu cần đổi những phần đó phải giải thích discovery và xin duyệt phạm vi mới. Generated dist, screenshot output và test-results không commit; nếu sau này đưa ảnh vào report phải duyệt đích `assets/` và nguồn report riêng.

## Thứ tự triển khai và phụ thuộc

### Công việc 1: Chốt nguồn UI và điều kiện làm việc

Phụ thuộc: xác minh workspace đang ở nhánh `feat/VN-26-front-end-demo` và công cụ hiện có. Spec, plan và phạm vi tài nguyên đã được duyệt; quyền Git/cài đặt áp dụng riêng khi thực sự cần.

- [ ] Xác nhận nhánh `feat/VN-26-front-end-demo`, working tree, dependency và toolchain; bảo toàn thay đổi đang có. Chỉ liên kết Issue đã xác minh khi ghi nhận công việc. Các thao tác Git ngoài sửa file cần quyền riêng.
- [ ] Ping/list_files/get_pages, xác nhận lại Pumo Version 2; nếu có nhiều file thì claim đúng session bằng Figwright trước khi đọc.
- [ ] Đọc full từng cụm và instance dùng trong spec; full tree bị cắt phải đọc theo section. Kiểm tra motion từng root triển khai, không áp giả định từ form sang tất cả màn.
- [ ] Kiểm tra source/font/license; export asset chỉ vào các đích đã duyệt. Giữ nguyên Figma. Ghi nguồn node và khác biệt hợp lệ ngay trong spec nếu có phát hiện.

Đầu ra để review: danh sách asset/font thực, thông số vai trò so với spec, môi trường chạy check có sẵn; nếu phải cài mới thì dừng ở installation gate. Chưa dựng UI bằng font thay thế rồi coi là hoàn tất.

### Công việc 2: Dữ liệu và nghiệp vụ có thể kiểm thử độc lập

Phụ thuộc: công việc 1. Fixture và đồng hồ demo cố định trong spec đã được duyệt.

- [ ] Viết contract test schema và domain test trước cho fixture mới 10 giao dịch, hai bộ số demo và bất biến phân bổ không đổi nguồn/thu chi.
- [ ] Định nghĩa schema shared, export qua entrypoint hiện có; build shared để web import được; không sửa output dist bằng tay.
- [ ] Dùng đồng hồ 30/11/2026 18:00; báo cáo một điểm mỗi ngày; hai biểu đồ mặc định 01–11/11 qua cùng `getDefaultReportRange`, không thay đồng hồ lưu trữ; khoảng lọc 01/10–30/11 tránh mở rộng chuỗi ngày không giới hạn.
- [ ] Viết money/date parser, selector số dư/ngân sách/report, command cấp thêm/ghi chi theo spec. Phân biệt filter ngày với số dư hiện tại và kỳ ngân sách.
- [ ] Kiểm tra invalid date, UTC/local date, safe integer, số dư bằng 0, vượt ngân sách, ngưỡng 80/100%, hạn mức 0, tổng chi 0, grouping không mất ngày và không đếm allocation là chi.

Đầu ra để review: domain chạy trong Node không import React/DOM/storage; test ra chính xác các con số trong spec. Không cần tạo test cho từng getter/style nhỏ chỉ để tăng số lượng.

### Công việc 3: Persistence và phiên demo

Phụ thuộc: schema/command/selectors công việc 2.

- [ ] Test repository với fake storage: load mới, round-trip, error lúc ghi, JSON hỏng, version lạ, quan hệ ID sai, stale revision, operation ID trùng và trùng ID khác payload.
- [ ] Implement port/adapter: tuần tự command, persist một snapshot trước khi công bố, lookup operation cũ, không ghi default đè snapshot lỗi; reset đúng key và trạng thái.
- [ ] Test và implement login/logout/marker phiên; trim email, che password ở UI sau này, không persist password nhập. Đăng xuất giữ sổ tài chính.
- [ ] Reset chỉ hiện với `?demoTools=1` trước hash; UI tải lỗi có Thử lại/Khôi phục với xác nhận riêng. Không hiển thị credential/nhãn demo/chi tiết storage trong luồng thường.
- [ ] Test lỗi reset/khởi tạo, giữ key không liên quan; event storage từ tab khác làm state cũ không tiếp tục ghi im lặng. Ghi rõ giới hạn single writer, không tuyên bố transaction đa tab.

Đầu ra để review: cùng repository phục vụ mọi feature, fake lỗi xác định cho test, không có UI test knob trong dữ liệu sản phẩm.

### Công việc 4: Shell, route và login

Phụ thuộc: công việc 1 và 3.

- [ ] Tạo token CSS/asset/font và primitives vừa đủ nơi dùng; AppShell header/sidebar, menu Kim Hữu, responsive drawer, Modal/focus.
- [ ] Provider và context/hook tách file đúng React Refresh; không reset hoặc ghi lặp vì StrictMode. Hook listener có cleanup.
- [ ] Implement allowlist hash route/query, guard phiên, route lạ và deep link chờ login; build base `/Pumo/` và script preview.
- [ ] Thay smoke test scaffold bằng kiểm tra login, tên Kim Hữu, protected route và đăng xuất. Kiểm tra mở route trực tiếp/reload/back bằng browser trên build preview.

Đầu ra để review: skeleton điều hướng hoạt động với asset/font thật, không có nút ngoài scope giả thành công. Chưa coi screenshot đúng khi font chưa tải.

### Công việc 5: Kịch bản xuyên suốt

Phụ thuộc: công việc 2–4.

- [ ] Tổng quan và Nguồn tiền đọc selectors chung, giữ chính xác vai trò UI gốc. Ghi chi có entrypoint từ Tổng quan và Ví.
- [ ] Ngân sách và form phân bổ số bổ sung: preview, hủy, xác nhận, loading/error. Không thêm engine kỳ hoặc thao tác thu hồi/điều chuyển.
- [ ] Form chi: input thật, selection, date/note, xem trước số dư trong cùng form, sửa trực tiếp, Hủy, Lưu khoản chi, kết quả lưu và link tới lịch sử. Kiểm tra đường ghi chi thông thường tối đa 4 thao tác.
- [ ] Lịch sử/chi tiết/filter dùng hash query; không có kết quả, lỗi ngày; Báo cáo dùng cùng dữ liệu và drill-down, chart SVG động dùng lại tại Tổng quan.
- [ ] Reset và logout; chạy hai bộ input trong spec và kiểm tra reload không mất giao dịch/phân bổ; mọi tên liên quan lấy từ profile.

Đầu ra để review: toàn bộ DEMO-01–11 chạy được local; chưa mở rộng U211, U303, U301, mục tiêu, lịch định kỳ hoặc AI. Nếu cần thay đổi công thức/report hoặc contract/API vượt port cục bộ thì quay lại duyệt.

### Công việc 6: Responsive, hình thức và kiểm tra repo

Phụ thuộc: công việc 5.

- [ ] Kiểm tra toàn bộ kích thước/breakpoint trong spec, kể cả form dài có lỗi, bàn phím, drawer, filter, empty và save error; không chỉ kiểm tra Tổng quan.
- [ ] Đối chiếu token và screenshot browser/Figma theo quy trình bên dưới; sửa sai lệch trong scope, không đổi design Figma để làm ảnh khớp.
- [ ] Chạy đầy đủ các check CONTRIBUTING/CI sau khi môi trường được cấp quyền và sẵn sàng. Ghi failure hiện có tách khỏi regression của thay đổi; không nới rule để bỏ lỗi.
- [ ] Cập nhật đúng hướng dẫn chạy/testing và AI Log đã được xác nhận; tự rà diff/file allowlist và spec/plan trước bàn giao UI để duyệt.

Đầu ra: browser evidence, kết quả check thực và hạn chế theo môi trường để xác nhận điều kiện phát hành bản demo. Sau quyền Git/publish cụ thể, đưa bản đã kiểm tra lên Pages để người dùng duyệt UI trước khi xét phạm vi 2.

### Công việc 7: GitHub Pages và link thật

Phụ thuộc: công việc 6 đạt các check liên quan, Pro/Pages và nội dung demo công khai được xác nhận, có quyền Git/publish cụ thể. Người dùng duyệt UI sau khi mở được bản Pages.

- [ ] Xác minh gói Pro đang hiệu lực, private repository đủ điều kiện Pages, Actions được bật, environment `github-pages` và quyền nguồn phát hành.
- [ ] Chuẩn bị workflow deploy trong nhánh `feat/VN-26-front-end-demo`; build/check trên đúng source đã kiểm tra. Nguồn phát hành là `main` sau quyền tích hợp/phát hành tương ứng.
- [ ] Sau quyền Git tương ứng, tích hợp qua PR vào `main` theo handbook; sau quyền publish, cấu hình Pages dùng GitHub Actions và chạy workflow đúng revision đã kiểm tra.
- [ ] Mở URL từ deployment output và chạy checklist link thật; ghi deployment URL/kết quả trong bàn giao, không đánh dấu đạt bằng cách chỉ nhìn build xanh.

Đầu ra để người dùng duyệt UI: site thật qua kiểm tra; nếu quyền/gói/tool chưa đáp ứng thì báo rõ điều kiện thiếu, dừng phần publish mà không đổi nền tảng hoặc visibility ngoài duyệt.

## Kế hoạch kiểm thử

### Logic và contract

Vitest giữ environment Node/include hiện có. Shared kiểm tra schema/ID/version/input/output; domain kiểm tra công thức, allocation invariants, expense đúng nguồn/mục đích/kỳ, tiền nguyên, chuỗi ngày và nhánh bằng 0. Repository kiểm tra toàn bộ thao tác và lỗi storage qua fake storage; chỉ công bố snapshot sau thành công. Các test tập trung hành vi có rủi ro và bảng số trong spec, không sao chép implementation.

| Nhóm dữ liệu      | Kỳ vọng kiểm tra                                                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Fixture chuẩn     | 10 giao dịch, thu 100.000, chi 800.000, tài sản 6.350.000; số dư từng nguồn khớp opening ledger                                             |
| Bổ sung/chi chuẩn | 200.000 rồi 50.000 ra toàn bộ cột Sau ghi chi của spec                                                                                      |
| Input khác        | 300.000 rồi 75.000 ra bộ đối chứng; chi từ Ngân hàng/Đi lại chỉ đổi nguồn/mục đích đó                                                       |
| Boundary          | 0/âm/decimal/group sai/overflow; chi đúng số dư, vượt số dư; cấp đúng chưa phân bổ, vượt phần này; vượt ngân sách nhưng nguồn đủ            |
| Ngày              | 31/02, ngày tương lai, ngoài kỳ demo; khoảng đảo; offset +07 không lệch ngày; ngày đầu/cuối khoảng được tính đúng một lần                   |
| Độ tin cậy        | Double submit, duplicate operation, lỗi setItem, retry, reset lỗi/hủy, corrupt/version state, storage event, dữ liệu bên ngoài key được giữ |

### E2E, smoke và responsive

Playwright chuyển từ Vite dev root sang **preview của production build có base `/Pumo/`**. Build shared/web là tiền điều kiện; config không tự ngầm tải browser/package. Smoke giữ một test ngắn: load `/Pumo/`, login bằng input thực, nhận tên Kim Hữu và Tổng quan. Các file e2e khác bao phủ full scenario, boundary, persistence/reset, keyboard và layout. `ui-revision.spec.ts` kiểm tra Pumi không đè nhau ở 1366/1440/1480/1672/390 px, UI mặc định không in credential/nhãn demo, công cụ reset phải opt-in, 11 điểm mặc định và khoảng chọn khác, tooltip chuột/touch/bàn phím và dữ liệu cũ giữ nguyên sau nâng đồng hồ. Form/modal và toàn bộ màn được kiểm tra ở các chiều rộng này tại zoom 100%.

Mỗi test dùng browser context/storage độc lập, reset qua UI đã bật `?demoTools=1` hoặc fixture đã khai báo; không phụ thuộc thứ tự test trước. Save error tạo bằng storage injection ở test, sau đó phục hồi và thử lại; phải assert cả DOM lẫn snapshot vẫn nguyên khi lỗi. Không chỉ sửa localStorage thành số mong muốn rồi coi như thao tác UI đã chạy.

Các project đề xuất: Chromium desktop, Chromium viewport mobile cho PR; Chromium/Firefox/WebKit cho lượt kiểm tra phát hành khi browser có sẵn hoặc cài đặt đã được duyệt. Browser mobile giả lập và WebKit là bằng chứng tự động; Safari/iOS/Android thật cần kiểm tra thực và ghi thiết bị, không quy đổi giả lập thành đã chạy trên điện thoại.

### Đối chiếu Figma và ảnh report

1. Xác nhận đúng file/page/node và đọc full instance, visibility/override trước khi dựng baseline. Không dùng master style hoặc CSS report làm nguồn thay thế.
2. Xuất ảnh tham chiếu các root của kịch bản ở scale 1 sau khi được duyệt ghi asset/bằng chứng. Browser chụp CSS viewport 1672×941, DPR 1, zoom 100%, chờ `document.fonts.ready`, ảnh decode và layout ổn định.
3. So ảnh theo từng vùng: header/nav, card, form, lịch sử, ngân sách và chart; đối chiếu computed font/weight/size/line-height/letter spacing, màu, inset/gap, border/radius/shadow và kích thước control với thông số Figwright. Cho phép khác biệt nội dung đã duyệt và anti-aliasing, không bỏ qua lệch style.
4. So trước phân bổ với frame D0; sau phân bổ/chi dùng bảng số của spec khi nội dung khác Figma D1. Overlay/diff cần chỉ rõ vùng khác do dữ liệu để không che sai lệch layout. Không duyệt baseline tự động chỉ vì ảnh khác.
5. Chụp các trạng thái report và mobile trong spec sau khi luồng chạy thật; lưu output test ở đường dẫn bị ignore. Thêm ảnh vào report/assets hoặc đổi nguồn report chỉ theo một phạm vi được duyệt riêng.

Đường thu/chi dùng helper SVG `features/reports/monotone-path.ts`, giới hạn độ dốc cubic theo các điểm kề. Unit test kiểm tra tọa độ chính xác, không vượt đỉnh/đáy, đoạn 0 nằm ngang và tiếp tuyến liên tục; `chart-refinement.spec.ts` kiểm tra phạm vi/tổng/tooltip và vùng tô cùng đường cong. Không sửa fixture, đồng hồ, adapter lưu trữ hoặc layout để làm mượt.

Không ấn định tỷ lệ pixel diff giả là bằng chứng đúng tuyệt đối. Tiêu chí desktop: giá trị token cùng vai trò đúng, nội dung/control không lệch khung hoặc cắt chữ, mọi khác biệt hình ảnh có nguyên nhân cụ thể và được review. Screenshot test dùng baseline browser đã review; Figma comparison là bước đối chiếu riêng.

### Check bắt buộc sau implementation

| Check từ root       | Phạm vi và điều kiện                                                                                                                                        |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm lint`         | ESLint toàn repo, Hooks/Refresh và unused vars; không bật cache ngoài phê duyệt                                                                             |
| `pnpm typecheck`    | Build shared rồi recursive typecheck; có ghi dist nên chỉ chạy sau implementation approval                                                                  |
| `pnpm test`         | Vitest contract/domain/repository hiện có và mới; giữ health test                                                                                           |
| `pnpm test:api`     | .NET test hiện có theo CONTRIBUTING/CI dù API không đổi; cần .NET 10 và dependencies sẵn có, không tự cài hoặc kết nối DB                                   |
| `pnpm build`        | Shared/API/web theo root script, bảo đảm không phá monorepo; khác với build artifact chỉ frontend cho Pages                                                 |
| `pnpm docs:check`   | AST JS/TS, Python documentation và kiểm tra cấu trúc/link report. Nếu pnpm chạy Python không có `-B`, dùng môi trường không ghi bytecode khi còn ở khảo sát |
| `pnpm test:e2e`     | UI trên build preview có `/Pumo/`, test suite đã thay smoke scaffold; browser phải được chuẩn bị có phép                                                    |
| `pnpm format:check` | Check Prettier toàn repo theo CI, không tự format file ngoài diff                                                                                           |
| `pnpm test:python`  | Check bổ sung trong CI tài liệu khi docs/guides thay đổi; giữ kết quả thật, không dùng để khẳng định frontend hoạt động                                     |

Các tên check trên mô tả việc chạy sau duyệt, không phải lệnh đã chạy hoặc quyền cài môi trường. Nếu baseline có lỗi ngoài phạm vi, ghi riêng và xin quyết định trước khi sửa file không thuộc kế hoạch. Tự kiểm tra tài liệu hiện tại dùng đọc nguồn, link và formatter check không ghi; không chạy report build để lấy kết quả docs.

## Thiết kế deploy Pages

### Nguồn và quyền phát hành

Phát hành từ `main` sau quyền tích hợp và publish cụ thể. Toàn bộ thay đổi frontend được thực hiện trên `feat/VN-26-front-end-demo`; giữ nhánh làm việc hiện tại. Workflow mới là `deploy-web.yml`, tách khỏi report workflow và chỉ deploy ref phát hành đã được cấp quyền.

Trigger dự kiến: push lên `main` khi frontend/shared/lockfile/package/test cấu hình liên quan đổi, và `workflow_dispatch` chỉ cho ref `main`. Không chỉ dùng path filter của frontend rồi bỏ qua khi shared ảnh hưởng build. PR chạy CI validation, không deploy. Environment `github-pages` giới hạn source branch `main`, thêm review bảo vệ nếu tài khoản/repo hỗ trợ và chủ repo muốn bật.

### Pipeline dự kiến

1. Checkout source, dùng Node 24 và pnpm 12.14.0 phù hợp repo, restore dependency cache; bước install frozen lockfile trên runner chỉ thực hiện trong workflow đã được duyệt môi trường, không cập nhật lockfile.
2. Job kiểm tra trong chính workflow phát hành chạy lint, typecheck, unit test, build, format, API test và documentation checks theo cấu hình repo trên source của commit cần phát hành. Dùng toolchain như các workflow hiện có. Các job có dependency rõ bằng `needs`; kết quả kiểm tra được dùng trực tiếp làm điều kiện deploy.
3. Build web ra `apps/web/dist`; e2e Chromium trên preview `/Pumo/` trước upload. Không gọi API/database trong runtime hoặc nhét report/source/secret vào artifact.
4. Dùng `actions/configure-pages`, `actions/upload-pages-artifact` nhận **chính `apps/web/dist`**; index ở root artifact, không upload root repo.
5. Deploy job `needs` các job kiểm tra và build/e2e thành công trong cùng workflow, permissions `contents: read`, `pages: write`, `id-token: write`; environment `github-pages` và URL từ deployment output. Dùng `actions/deploy-pages`; các job kiểm tra/build giữ `contents: read`.
6. Concurrency theo Pages; tuần tự publish để tránh kết quả cũ ghi đè bản mới. Chọn version action được GitHub hỗ trợ tại lúc triển khai, giữ action hiện hữu nếu không cần đổi. Không nâng toolchain/dependency ngoài scope.

Theo [GitHub custom workflow](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages), cần kiểm tra source Pages và environment/quyền deployment. Phần này là thiết kế workflow, chưa có YAML production hoặc thao tác publish.

### Kiểm tra link thật và phục hồi

| Kiểm tra           | Kết quả cần quan sát                                                                                                                                                                      |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| URL từ deployment  | HTML/JS/CSS/font/logo/Pumi tải đúng dưới `/Pumo/`, không 404, không request backend, console không lỗi runtime                                                                            |
| Direct link/reload | Mở `#/reports` và `#/wallets/transactions` ở session mới → login → đúng màn; reload giữ màn/dữ liệu, không 404                                                                            |
| Back/Forward       | Đổi route và filter báo cáo → lịch sử → Back/Forward khôi phục đúng route/query, không duplicate mutation                                                                                 |
| Persistence        | Ghi phân bổ/chi trên site thật, reload rồi đối chiếu số; logout/login lại vẫn còn; reset về fixture                                                                                       |
| Desktop/mobile     | Luồng chuẩn chạy trên link thật ở viewport desktop/mobile, ảnh và font đúng; kết quả local không thay thế bước này                                                                        |
| Lỗi phát hành      | Giữ deployment trước khi build mới lỗi; khi bản mới lỗi runtime, chỉ redeploy artifact/source đã xác minh trước đó sau quyền publish. Không reset Git hoặc sửa source gấp ngoài quy trình |

Thông tin chưa xác minh tại khảo sát: quyền lợi Pro thực đang kích hoạt/hết hạn, Pages settings, environment protection, Actions allowance cho repo private, URL deployment và lỗi thực ở browser. Không tự đổi repo thành public để vượt điều kiện Pages. [GitHub Education](https://education.github.com/pack) và [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site) phải được kiểm tra lại lúc deploy; nguồn private không làm site demo thông thường trở thành riêng tư.

## Quyết định đã duyệt và điều kiện thực hiện

| Quyết định                  | Đề xuất và lý do                                                                                                                                                                                                              |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kiến trúc                   | Chọn A: context/provider, domain thuần, repository nghiệp vụ, Zod shared, hash routing; dùng dependency hiện có.                                                                                                              |
| Fixture và clock            | Giữ số ban đầu Version 2, đồng hồ demo 30/11/2026, kỳ tháng 11, chi trong 01–30/11; fixture mới phân tách 10 dòng, dữ liệu lưu cũ chỉ nâng đồng hồ; opening balance/giờ mẫu/quỹ 500.000 là dữ liệu demo đã duyệt.             |
| Ý nghĩa phân bổ             | Số bổ sung cho Ăn uống; ví khác chỉ xem. Ghi chi có xem trước trong cùng form và Lưu khoản chi trực tiếp; đường thông thường tối đa 4 thao tác nghiệp vụ.                                                                     |
| Giới hạn input              | VND nguyên tối đa 999.999.999 mỗi thao tác, ghi chú 200 ký tự; chi vượt ngân sách được nếu nguồn đủ; lọc/report theo spec.                                                                                                    |
| Auth/persistence            | Credential giả công bố cho demo; marker phiên đến logout, một tab ghi; snapshot một key, lỗi giữ dữ liệu, reset giữ phiên.                                                                                                    |
| Responsive/nội dung bổ sung | Breakpoint/layout theo spec; các mục ngoài scope không khả dụng có giải thích; profile chỉ đọc trong menu.                                                                                                                    |
| Asset/font                  | Export asset Version 2 gốc và bổ sung Inter WOFF2/license từ nguồn chính thức đã được duyệt trong allowlist. Cài package/browser/tool/font hệ thống mới vẫn theo installation gate.                                           |
| Phạm vi file                | Allowlist dưới đây được duyệt cho phạm vi 1, gồm hướng dẫn chạy/testing. Xác nhận người phụ trách AI Log trước khi ghi; giữ API, dependency/lockfile và nguồn report trong phạm vi chỉ đọc.                                   |
| Release                     | Code trên `feat/VN-26-front-end-demo`; nguồn phát hành `main`, base `/Pumo/`, hash route, Actions build shared/web. Kiểm tra local → cấp quyền Git/publish → Pages → người dùng duyệt UI; phạm vi 2 chờ quyết định sau duyệt. |

Triển khai phạm vi 1 theo thứ tự trên trong nhánh `feat/VN-26-front-end-demo`. Sau các check local và quyền phát hành cụ thể, bàn giao link Pages để người dùng duyệt UI. Mở rộng 45 Use Case và tích hợp backend cần quyết định tiếp theo.
