# Naming convention

| Đối tượng                 | Quy ước / ví dụ                                   |
| ------------------------- | ------------------------------------------------- |
| Folder, Markdown          | kebab-case: `test-cases`, `test-plan.md`          |
| React component           | PascalCase: `WalletCard`                          |
| TypeScript type/interface | PascalCase: `WalletSummary`                       |
| Function, variable        | camelCase: `calculateBalance`, `currentBalance`   |
| Hằng toàn cục bất biến    | UPPER_SNAKE_CASE: `MAX_RETRY_COUNT`               |
| React hook                | `useWallets`                                      |
| C# type và phương thức    | PascalCase: `LedgerDbContext`, `SaveChangesAsync` |
| Database model/table      | Theo mô hình EF Core đã được nhóm duyệt           |
| API route                 | kebab-case: `/source-wallets`                     |
| Test file                 | `*.test.ts`, `*.spec.ts`, `*Tests.cs`             |
| Requirement ID            | `FR-1-01`, `NFR-01`                               |
| Use Case ID               | `U101`                                            |
| Change ID                 | `CHG-01`                                          |
| Test Case ID              | `TC-001` (cấp tại hồ sơ Template 3)               |
| ADR ID                    | `ADR-001`                                         |

Dùng tên phản ánh đúng ý nghĩa miền nghiệp vụ; tránh `data1`, `func2`. Giữ nguyên các tên biểu mẫu yêu cầu như `AIlog.md`.
