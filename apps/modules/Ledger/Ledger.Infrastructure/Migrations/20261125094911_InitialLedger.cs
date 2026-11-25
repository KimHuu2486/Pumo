using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pumo.Ledger.Migrations
{
    /// <inheritdoc />
    public partial class InitialLedger : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.EnsureSchema(
                name: "ledger");

            migrationBuilder.CreateTable(
                name: "bank_connections",
                schema: "ledger",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    Provider = table.Column<string>(type: "text", nullable: false),
                    ProtectedAccessToken = table.Column<string>(type: "text", nullable: false),
                    ProtectedRefreshToken = table.Column<string>(type: "text", nullable: true),
                    AccessTokenExpiresAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    WebhookSecret = table.Column<string>(type: "text", nullable: false),
                    RemoteWebhookId = table.Column<string>(type: "text", nullable: true),
                    ConnectedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    UpdatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_bank_connections", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "purpose_wallets",
                schema: "ledger",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    Name = table.Column<string>(type: "text", nullable: false),
                    NormalizedName = table.Column<string>(type: "text", nullable: false),
                    IsActive = table.Column<bool>(type: "boolean", nullable: false),
                    Color = table.Column<string>(type: "text", nullable: false),
                    Icon = table.Column<string>(type: "text", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_purpose_wallets", x => x.Id);
                    table.UniqueConstraint("AK_purpose_wallets_UserId_Id", x => new { x.UserId, x.Id });
                });

            migrationBuilder.CreateTable(
                name: "source_wallets",
                schema: "ledger",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    Name = table.Column<string>(type: "text", nullable: false),
                    NormalizedName = table.Column<string>(type: "text", nullable: false),
                    ArchivedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    DeletedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    UnlinkedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    ExcludeBalanceUntil = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    BalanceVnd = table.Column<long>(type: "bigint", nullable: false),
                    Provider = table.Column<string>(type: "text", nullable: true),
                    ProviderAccountId = table.Column<string>(type: "text", nullable: true),
                    BalanceConfirmedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    LinkedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    AwaitingReconciliation = table.Column<bool>(type: "boolean", nullable: false),
                    BalanceSyncMode = table.Column<string>(type: "text", nullable: false, defaultValue: "authoritative"),
                    SourceType = table.Column<string>(type: "text", nullable: false),
                    Color = table.Column<string>(type: "text", nullable: false),
                    Icon = table.Column<string>(type: "text", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_source_wallets", x => x.Id);
                    table.UniqueConstraint("AK_source_wallets_UserId_Id", x => new { x.UserId, x.Id });
                    table.CheckConstraint("nonnegative_manual_balance", " \"ProviderAccountId\" IS NOT NULL OR \"BalanceVnd\" >= 0 ");
                });

            migrationBuilder.CreateTable(
                name: "transactions",
                schema: "ledger",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    SourceWalletId = table.Column<Guid>(type: "uuid", nullable: false),
                    PurposeWalletId = table.Column<Guid>(type: "uuid", nullable: true),
                    AmountVnd = table.Column<long>(type: "bigint", nullable: false),
                    IsExpense = table.Column<bool>(type: "boolean", nullable: false),
                    OccurredAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    Note = table.Column<string>(type: "text", nullable: true),
                    ProviderEventId = table.Column<string>(type: "text", nullable: true),
                    RequestId = table.Column<Guid>(type: "uuid", nullable: true),
                    TransferId = table.Column<Guid>(type: "uuid", nullable: true),
                    IsClassified = table.Column<bool>(type: "boolean", nullable: false),
                    GoalId = table.Column<Guid>(type: "uuid", nullable: true),
                    IsDeleted = table.Column<bool>(type: "boolean", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_transactions", x => x.Id);
                    table.CheckConstraint("valid_entry", " \"AmountVnd\" > 0 AND (\"IsExpense\" OR \"PurposeWalletId\" IS NULL) ");
                    table.CheckConstraint("valid_goal_link", " \"GoalId\" IS NULL OR (\"IsExpense\" AND \"PurposeWalletId\" IS NULL AND \"TransferId\" IS NULL) ");
                    table.ForeignKey(
                        name: "FK_transactions_purpose_wallets_UserId_PurposeWalletId",
                        columns: x => new { x.UserId, x.PurposeWalletId },
                        principalSchema: "ledger",
                        principalTable: "purpose_wallets",
                        principalColumns: new[] { "UserId", "Id" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_transactions_source_wallets_UserId_SourceWalletId",
                        columns: x => new { x.UserId, x.SourceWalletId },
                        principalSchema: "ledger",
                        principalTable: "source_wallets",
                        principalColumns: new[] { "UserId", "Id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_bank_connections_Provider_WebhookSecret",
                schema: "ledger",
                table: "bank_connections",
                columns: new[] { "Provider", "WebhookSecret" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_bank_connections_UserId_Provider",
                schema: "ledger",
                table: "bank_connections",
                columns: new[] { "UserId", "Provider" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_purpose_wallets_UserId_NormalizedName",
                schema: "ledger",
                table: "purpose_wallets",
                columns: new[] { "UserId", "NormalizedName" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_source_wallets_ArchivedAt",
                schema: "ledger",
                table: "source_wallets",
                column: "ArchivedAt");

            migrationBuilder.CreateIndex(
                name: "IX_source_wallets_Provider_ProviderAccountId",
                schema: "ledger",
                table: "source_wallets",
                columns: new[] { "Provider", "ProviderAccountId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_source_wallets_UserId_NormalizedName",
                schema: "ledger",
                table: "source_wallets",
                columns: new[] { "UserId", "NormalizedName" },
                unique: true,
                filter: " \"DeletedAt\" IS NULL ");

            migrationBuilder.CreateIndex(
                name: "IX_transactions_SourceWalletId_ProviderEventId",
                schema: "ledger",
                table: "transactions",
                columns: new[] { "SourceWalletId", "ProviderEventId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_transactions_TransferId_IsExpense",
                schema: "ledger",
                table: "transactions",
                columns: new[] { "TransferId", "IsExpense" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_transactions_UserId_CreatedAt",
                schema: "ledger",
                table: "transactions",
                columns: new[] { "UserId", "CreatedAt" });

            migrationBuilder.CreateIndex(
                name: "IX_transactions_UserId_OccurredAt_Id",
                schema: "ledger",
                table: "transactions",
                columns: new[] { "UserId", "OccurredAt", "Id" });

            migrationBuilder.CreateIndex(
                name: "IX_transactions_UserId_PurposeWalletId",
                schema: "ledger",
                table: "transactions",
                columns: new[] { "UserId", "PurposeWalletId" });

            migrationBuilder.CreateIndex(
                name: "IX_transactions_UserId_RequestId",
                schema: "ledger",
                table: "transactions",
                columns: new[] { "UserId", "RequestId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_transactions_UserId_SourceWalletId",
                schema: "ledger",
                table: "transactions",
                columns: new[] { "UserId", "SourceWalletId" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "bank_connections",
                schema: "ledger");

            migrationBuilder.DropTable(
                name: "transactions",
                schema: "ledger");

            migrationBuilder.DropTable(
                name: "purpose_wallets",
                schema: "ledger");

            migrationBuilder.DropTable(
                name: "source_wallets",
                schema: "ledger");
        }
    }
}
