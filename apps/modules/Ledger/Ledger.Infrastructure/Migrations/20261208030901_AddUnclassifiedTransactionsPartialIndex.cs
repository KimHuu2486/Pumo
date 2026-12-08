using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pumo.Ledger.Migrations
{
    /// <inheritdoc />
    public partial class AddUnclassifiedTransactionsPartialIndex : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateIndex(
                name: "ix_transactions_unclassified_active",
                schema: "ledger",
                table: "transactions",
                columns: new[] { "UserId", "OccurredAt", "Id" },
                filter: " NOT \"IsDeleted\" AND NOT \"IsClassified\" ");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_transactions_unclassified_active",
                schema: "ledger",
                table: "transactions");
        }
    }
}
