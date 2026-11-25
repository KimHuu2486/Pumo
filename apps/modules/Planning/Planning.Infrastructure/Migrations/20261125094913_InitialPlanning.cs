using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pumo.Planning.Migrations
{
    /// <inheritdoc />
    public partial class InitialPlanning : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.EnsureSchema(
                name: "planning");

            migrationBuilder.CreateTable(
                name: "budget_periods",
                schema: "planning",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    StartOn = table.Column<DateOnly>(type: "date", nullable: false),
                    EndOnExclusive = table.Column<DateOnly>(type: "date", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_budget_periods", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "budget_plan_versions",
                schema: "planning",
                columns: table => new
                {
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    EffectiveFrom = table.Column<DateOnly>(type: "date", nullable: false),
                    Cadence = table.Column<string>(type: "text", nullable: false),
                    ItemsJson = table.Column<string>(type: "jsonb", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_budget_plan_versions", x => new { x.UserId, x.EffectiveFrom });
                });

            migrationBuilder.CreateTable(
                name: "goals",
                schema: "planning",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    Name = table.Column<string>(type: "text", nullable: false),
                    TargetVnd = table.Column<long>(type: "bigint", nullable: false),
                    SavedVnd = table.Column<long>(type: "bigint", nullable: false),
                    SpentVnd = table.Column<long>(type: "bigint", nullable: false),
                    Status = table.Column<string>(type: "text", nullable: false),
                    Color = table.Column<string>(type: "text", nullable: false),
                    Icon = table.Column<string>(type: "text", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_goals", x => x.Id);
                    table.CheckConstraint("valid_goal", " \"TargetVnd\" > 0 AND \"SavedVnd\" >= 0 AND \"SpentVnd\" >= 0 ");
                });

            migrationBuilder.CreateTable(
                name: "allocation_entries",
                schema: "planning",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    PeriodId = table.Column<Guid>(type: "uuid", nullable: false),
                    RequestId = table.Column<Guid>(type: "uuid", nullable: false),
                    PurposeId = table.Column<Guid>(type: "uuid", nullable: false),
                    AmountVnd = table.Column<long>(type: "bigint", nullable: false),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_allocation_entries", x => x.Id);
                    table.ForeignKey(
                        name: "FK_allocation_entries_budget_periods_PeriodId",
                        column: x => x.PeriodId,
                        principalSchema: "planning",
                        principalTable: "budget_periods",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "automatic_grants",
                schema: "planning",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    PeriodId = table.Column<Guid>(type: "uuid", nullable: false),
                    TargetId = table.Column<Guid>(type: "uuid", nullable: false),
                    TargetType = table.Column<string>(type: "text", nullable: false),
                    PlannedVnd = table.Column<long>(type: "bigint", nullable: false),
                    GrantedVnd = table.Column<long>(type: "bigint", nullable: false),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_automatic_grants", x => x.Id);
                    table.ForeignKey(
                        name: "FK_automatic_grants_budget_periods_PeriodId",
                        column: x => x.PeriodId,
                        principalSchema: "planning",
                        principalTable: "budget_periods",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "goal_expenses",
                schema: "planning",
                columns: table => new
                {
                    TransactionId = table.Column<Guid>(type: "uuid", nullable: false),
                    GoalId = table.Column<Guid>(type: "uuid", nullable: false),
                    FromSavedVnd = table.Column<long>(type: "bigint", nullable: false),
                    TopupVnd = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_goal_expenses", x => x.TransactionId);
                    table.CheckConstraint("valid_goal_expense", " \"FromSavedVnd\" >= 0 AND \"TopupVnd\" >= 0 ");
                    table.ForeignKey(
                        name: "FK_goal_expenses_goals_GoalId",
                        column: x => x.GoalId,
                        principalSchema: "planning",
                        principalTable: "goals",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "goal_movements",
                schema: "planning",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    GoalId = table.Column<Guid>(type: "uuid", nullable: false),
                    RequestId = table.Column<Guid>(type: "uuid", nullable: false),
                    AmountVnd = table.Column<long>(type: "bigint", nullable: false),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_goal_movements", x => x.Id);
                    table.ForeignKey(
                        name: "FK_goal_movements_goals_GoalId",
                        column: x => x.GoalId,
                        principalSchema: "planning",
                        principalTable: "goals",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_allocation_entries_PeriodId_RequestId_PurposeId",
                schema: "planning",
                table: "allocation_entries",
                columns: new[] { "PeriodId", "RequestId", "PurposeId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_automatic_grants_PeriodId_TargetId",
                schema: "planning",
                table: "automatic_grants",
                columns: new[] { "PeriodId", "TargetId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_budget_periods_UserId_StartOn",
                schema: "planning",
                table: "budget_periods",
                columns: new[] { "UserId", "StartOn" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_goal_expenses_GoalId",
                schema: "planning",
                table: "goal_expenses",
                column: "GoalId");

            migrationBuilder.CreateIndex(
                name: "IX_goal_movements_GoalId_RequestId",
                schema: "planning",
                table: "goal_movements",
                columns: new[] { "GoalId", "RequestId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_goals_UserId_Status",
                schema: "planning",
                table: "goals",
                columns: new[] { "UserId", "Status" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "allocation_entries",
                schema: "planning");

            migrationBuilder.DropTable(
                name: "automatic_grants",
                schema: "planning");

            migrationBuilder.DropTable(
                name: "budget_plan_versions",
                schema: "planning");

            migrationBuilder.DropTable(
                name: "goal_expenses",
                schema: "planning");

            migrationBuilder.DropTable(
                name: "goal_movements",
                schema: "planning");

            migrationBuilder.DropTable(
                name: "budget_periods",
                schema: "planning");

            migrationBuilder.DropTable(
                name: "goals",
                schema: "planning");
        }
    }
}
