using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pumo.Ledger.Migrations
{
    /// <inheritdoc />
    public partial class FreezeDeltaReconciliationBaseline : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<long>(
                name: "ConfirmedBaselineVnd",
                schema: "ledger",
                table: "source_wallets",
                type: "bigint",
                nullable: true);

            migrationBuilder.AddColumn<long>(
                name: "UnappliedExpenseVnd",
                schema: "ledger",
                table: "source_wallets",
                type: "bigint",
                nullable: false,
                defaultValue: 0L);

            // Wallets already reconciling keep their current balance as the frozen confirmed ceiling.
            migrationBuilder.Sql("""
                UPDATE ledger.source_wallets
                SET "ConfirmedBaselineVnd" = GREATEST("BalanceVnd", 0)
                WHERE "RequiresManualDeltaConfirmation";
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "ConfirmedBaselineVnd",
                schema: "ledger",
                table: "source_wallets");

            migrationBuilder.DropColumn(
                name: "UnappliedExpenseVnd",
                schema: "ledger",
                table: "source_wallets");
        }
    }
}
