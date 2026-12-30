using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pumo.Pumi.Migrations
{
    /// <inheritdoc />
    public partial class AddTelegramBotLinks : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "telegram_bot_link_codes",
                schema: "pumi",
                columns: table => new
                {
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    CodeHash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    ExpiresAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    CreatedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_telegram_bot_link_codes", x => x.UserId);
                });

            migrationBuilder.CreateTable(
                name: "telegram_bot_links",
                schema: "pumi",
                columns: table => new
                {
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    TelegramChatId = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    TelegramUserId = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    DisplayName = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    ConversationId = table.Column<Guid>(type: "uuid", nullable: false),
                    PendingDraftId = table.Column<Guid>(type: "uuid", nullable: true),
                    LinkedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    LastInteractionAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_telegram_bot_links", x => x.UserId);
                });

            migrationBuilder.CreateTable(
                name: "telegram_bot_processed_messages",
                schema: "pumi",
                columns: table => new
                {
                    MessageId = table.Column<string>(type: "character varying(160)", maxLength: 160, nullable: false),
                    ProcessedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_telegram_bot_processed_messages", x => x.MessageId);
                });

            migrationBuilder.CreateIndex(
                name: "IX_telegram_bot_link_codes_CodeHash",
                schema: "pumi",
                table: "telegram_bot_link_codes",
                column: "CodeHash",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_telegram_bot_links_TelegramChatId",
                schema: "pumi",
                table: "telegram_bot_links",
                column: "TelegramChatId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_telegram_bot_links_TelegramUserId",
                schema: "pumi",
                table: "telegram_bot_links",
                column: "TelegramUserId",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "telegram_bot_link_codes",
                schema: "pumi");

            migrationBuilder.DropTable(
                name: "telegram_bot_links",
                schema: "pumi");

            migrationBuilder.DropTable(
                name: "telegram_bot_processed_messages",
                schema: "pumi");
        }
    }
}
