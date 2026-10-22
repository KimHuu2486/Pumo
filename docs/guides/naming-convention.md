# Naming convention

| Đối tượng                 | Quy ước / ví dụ                                 |
| ------------------------- | ----------------------------------------------- |
| Folder, Markdown          | kebab-case: `test-cases`, `test-plan.md`        |
| React component           | PascalCase: `WalletCard`                        |
| TypeScript type/interface | PascalCase: `WalletSummary`                     |
| Function, variable        | camelCase: `calculateBalance`, `currentBalance` |
| Hằng toàn cục bất biến    | UPPER_SNAKE_CASE: `MAX_RETRY_COUNT`             |
| React hook                | `useWallets`                                    |
| Database model/table      | Theo schema Prisma đã được nhóm duyệt           |
| API route                 | kebab-case: `/source-wallets`                   |
| Test file                 | `*.test.ts`, `*.spec.ts`                        |
| Requirement ID            | `FR-001`, `NFR-001`                             |
| Use Case ID               | `UC-001`                                        |
| Test Case ID              | `TC-001`                                        |
| ADR ID                    | `ADR-001`                                       |

Các ID trên chỉ minh họa định dạng, chưa cấp cho nghiệp vụ. Dùng tên phản ánh ý nghĩa; tránh `data1`, `func2`. Giữ nguyên các tên biểu mẫu yêu cầu như `AIlog.md`.
