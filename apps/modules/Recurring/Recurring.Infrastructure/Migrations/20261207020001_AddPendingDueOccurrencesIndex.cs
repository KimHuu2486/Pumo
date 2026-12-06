using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pumo.Recurring.Migrations
{
    /// <inheritdoc />
    public partial class AddPendingDueOccurrencesIndex : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateIndex(
                name: "ix_occurrences_pending_due",
                schema: "recurring",
                table: "occurrences",
                columns: new[] { "DueOn", "ScheduleId", "UserId" },
                filter: "NOT \"IsSkipped\" AND \"TransactionId\" IS NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_occurrences_pending_due",
                schema: "recurring",
                table: "occurrences");
        }
    }
}
