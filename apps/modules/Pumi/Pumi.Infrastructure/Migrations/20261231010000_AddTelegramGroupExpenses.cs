using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pumo.Pumi.Migrations
{
    /// <inheritdoc />
    public partial class AddTelegramGroupExpenses : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "telegram_group_expenses",
                schema: "pumi",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    TelegramChatId = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    MessageDedupKey = table.Column<string>(type: "character varying(160)", maxLength: 160, nullable: true),
                    PayerTelegramUserId = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    PayerDisplayName = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    Description = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    TotalAmountVnd = table.Column<long>(type: "bigint", nullable: false),
                    ParticipantCount = table.Column<int>(type: "integer", nullable: false),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    CancelledAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_telegram_group_expenses", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "telegram_group_expense_shares",
                schema: "pumi",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    ExpenseId = table.Column<Guid>(type: "uuid", nullable: false),
                    TelegramChatId = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    DebtorKey = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    DebtorDisplayName = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    IsNamed = table.Column<bool>(type: "boolean", nullable: false),
                    AmountVnd = table.Column<long>(type: "bigint", nullable: false),
                    PaidAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    SettledByTelegramUserId = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: true),
                    SettledByName = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_telegram_group_expense_shares", x => x.Id);
                    table.ForeignKey(
                        name: "FK_telegram_group_expense_shares_telegram_group_expenses_Expen~",
                        column: x => x.ExpenseId,
                        principalSchema: "pumi",
                        principalTable: "telegram_group_expenses",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_telegram_group_expenses_TelegramChatId_CreatedAt",
                schema: "pumi",
                table: "telegram_group_expenses",
                columns: new[] { "TelegramChatId", "CreatedAt" });

            migrationBuilder.CreateIndex(
                name: "IX_telegram_group_expenses_TelegramChatId_MessageDedupKey",
                schema: "pumi",
                table: "telegram_group_expenses",
                columns: new[] { "TelegramChatId", "MessageDedupKey" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_telegram_group_expense_shares_ExpenseId",
                schema: "pumi",
                table: "telegram_group_expense_shares",
                column: "ExpenseId");

            migrationBuilder.CreateIndex(
                name: "IX_telegram_group_expense_shares_TelegramChatId_PaidAt",
                schema: "pumi",
                table: "telegram_group_expense_shares",
                columns: new[] { "TelegramChatId", "PaidAt" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "telegram_group_expense_shares",
                schema: "pumi");

            migrationBuilder.DropTable(
                name: "telegram_group_expenses",
                schema: "pumi");
        }
    }
}
