// Purpose: Add nullable unique ZaloSubject column to identity.accounts for Zalo Login OAuth v4 linking.
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pumo.Identity.Migrations
{
    /// <inheritdoc />
    public partial class AddZaloSubject : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "ZaloSubject",
                schema: "identity",
                table: "accounts",
                type: "text",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_accounts_ZaloSubject",
                schema: "identity",
                table: "accounts",
                column: "ZaloSubject",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_accounts_ZaloSubject",
                schema: "identity",
                table: "accounts");

            migrationBuilder.DropColumn(
                name: "ZaloSubject",
                schema: "identity",
                table: "accounts");
        }
    }
}
