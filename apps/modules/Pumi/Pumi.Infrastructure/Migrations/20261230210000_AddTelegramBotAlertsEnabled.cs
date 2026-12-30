using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pumo.Pumi.Migrations
{
    /// <inheritdoc />
    public partial class AddTelegramBotAlertsEnabled : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "AlertsEnabled",
                schema: "pumi",
                table: "telegram_bot_links",
                type: "boolean",
                nullable: false,
                defaultValue: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "AlertsEnabled",
                schema: "pumi",
                table: "telegram_bot_links");
        }
    }
}
