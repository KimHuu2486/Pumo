using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pumo.Ledger.Migrations
{
    /// <inheritdoc />
    public partial class SeparateDeltaReconciliationBaseline : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "DeltaBaselineAt",
                schema: "ledger",
                table: "source_wallets",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "RequiresManualDeltaConfirmation",
                schema: "ledger",
                table: "source_wallets",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            // Healthy active SePay links retain the legacy LinkedAt boundary and ProviderEventId deduplication.
            // BalanceConfirmedAt advances with movements and must not replace that boundary.
            // Existing reconciliation holds keep an unknown baseline and require manual confirmation.
            migrationBuilder.Sql("""
                UPDATE ledger.source_wallets
                SET "DeltaBaselineAt" = "LinkedAt"
                WHERE lower("Provider") = 'sepay'
                    AND "ProviderAccountId" IS NOT NULL
                    AND "ArchivedAt" IS NULL
                    AND "DeletedAt" IS NULL
                    AND NOT "AwaitingReconciliation";

                UPDATE ledger.source_wallets
                SET "RequiresManualDeltaConfirmation" = TRUE
                WHERE lower("Provider") = 'sepay' AND "AwaitingReconciliation";
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "DeltaBaselineAt",
                schema: "ledger",
                table: "source_wallets");

            migrationBuilder.DropColumn(
                name: "RequiresManualDeltaConfirmation",
                schema: "ledger",
                table: "source_wallets");
        }
    }
}
