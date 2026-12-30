// Purpose: Add nullable unique TelegramSubject column to identity.accounts for Telegram Login linking.
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pumo.Identity.Migrations
{
    /// <inheritdoc />
    public partial class AddTelegramSubject : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "TelegramSubject",
                schema: "identity",
                table: "accounts",
                type: "text",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_accounts_TelegramSubject",
                schema: "identity",
                table: "accounts",
                column: "TelegramSubject",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_accounts_TelegramSubject",
                schema: "identity",
                table: "accounts");

            migrationBuilder.DropColumn(
                name: "TelegramSubject",
                schema: "identity",
                table: "accounts");
        }
    }
}
