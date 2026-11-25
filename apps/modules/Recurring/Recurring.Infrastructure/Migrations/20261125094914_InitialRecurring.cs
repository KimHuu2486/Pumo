using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pumo.Recurring.Migrations
{
    /// <inheritdoc />
    public partial class InitialRecurring : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.EnsureSchema(
                name: "recurring");

            migrationBuilder.CreateTable(
                name: "schedules",
                schema: "recurring",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    Name = table.Column<string>(type: "text", nullable: false),
                    ExpectedAmountVnd = table.Column<long>(type: "bigint", nullable: false),
                    IsExpense = table.Column<bool>(type: "boolean", nullable: false),
                    Frequency = table.Column<string>(type: "text", nullable: false),
                    Interval = table.Column<int>(type: "integer", nullable: false),
                    ExpectedSourceId = table.Column<Guid>(type: "uuid", nullable: true),
                    FirstDueOn = table.Column<DateOnly>(type: "date", nullable: false),
                    NextDueOn = table.Column<DateOnly>(type: "date", nullable: false),
                    SuggestedPurposeId = table.Column<Guid>(type: "uuid", nullable: true),
                    RequiredGoalId = table.Column<Guid>(type: "uuid", nullable: true),
                    Status = table.Column<string>(type: "text", nullable: false, defaultValue: "active")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_schedules", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "occurrences",
                schema: "recurring",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    Name = table.Column<string>(type: "text", nullable: false),
                    ScheduleId = table.Column<Guid>(type: "uuid", nullable: false),
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    DueOn = table.Column<DateOnly>(type: "date", nullable: false),
                    IsExpense = table.Column<bool>(type: "boolean", nullable: false),
                    ExpectedAmountVnd = table.Column<long>(type: "bigint", nullable: false),
                    ExpectedSourceId = table.Column<Guid>(type: "uuid", nullable: true),
                    SuggestedPurposeId = table.Column<Guid>(type: "uuid", nullable: true),
                    RequiredGoalId = table.Column<Guid>(type: "uuid", nullable: true),
                    TransactionId = table.Column<Guid>(type: "uuid", nullable: true),
                    IsSkipped = table.Column<bool>(type: "boolean", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_occurrences", x => x.Id);
                    table.ForeignKey(
                        name: "FK_occurrences_schedules_ScheduleId",
                        column: x => x.ScheduleId,
                        principalSchema: "recurring",
                        principalTable: "schedules",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_occurrences_ScheduleId_DueOn",
                schema: "recurring",
                table: "occurrences",
                columns: new[] { "ScheduleId", "DueOn" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_occurrences_TransactionId",
                schema: "recurring",
                table: "occurrences",
                column: "TransactionId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_occurrences_UserId_DueOn",
                schema: "recurring",
                table: "occurrences",
                columns: new[] { "UserId", "DueOn" });

            migrationBuilder.CreateIndex(
                name: "IX_schedules_Status_NextDueOn",
                schema: "recurring",
                table: "schedules",
                columns: new[] { "Status", "NextDueOn" });

            migrationBuilder.CreateIndex(
                name: "IX_schedules_UserId_Status",
                schema: "recurring",
                table: "schedules",
                columns: new[] { "UserId", "Status" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "occurrences",
                schema: "recurring");

            migrationBuilder.DropTable(
                name: "schedules",
                schema: "recurring");
        }
    }
}
