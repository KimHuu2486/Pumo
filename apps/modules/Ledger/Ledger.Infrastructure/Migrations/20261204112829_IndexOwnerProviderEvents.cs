using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pumo.Ledger.Migrations
{
    /// <inheritdoc />
    public partial class IndexOwnerProviderEvents : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateIndex(
                name: "IX_transactions_UserId_ProviderEventId",
                schema: "ledger",
                table: "transactions",
                columns: new[] { "UserId", "ProviderEventId" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_transactions_UserId_ProviderEventId",
                schema: "ledger",
                table: "transactions");
        }
    }
}
