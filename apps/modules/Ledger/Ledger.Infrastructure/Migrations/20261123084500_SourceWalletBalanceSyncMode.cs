using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pumo.Ledger.Migrations
{
    /// <inheritdoc />
    public partial class SourceWalletBalanceSyncMode : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "BalanceSyncMode",
                schema: "ledger",
                table: "source_wallets",
                type: "text",
                nullable: false,
                defaultValue: "authoritative");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "BalanceSyncMode",
                schema: "ledger",
                table: "source_wallets");
        }
    }
}
