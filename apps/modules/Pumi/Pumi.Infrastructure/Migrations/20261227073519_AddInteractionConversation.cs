using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pumo.Pumi.Migrations
{
    /// <inheritdoc />
    public partial class AddInteractionConversation : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "ConversationId",
                schema: "pumi",
                table: "interactions",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_interactions_UserId_ConversationId_CreatedAt",
                schema: "pumi",
                table: "interactions",
                columns: new[] { "UserId", "ConversationId", "CreatedAt" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_interactions_UserId_ConversationId_CreatedAt",
                schema: "pumi",
                table: "interactions");

            migrationBuilder.DropColumn(
                name: "ConversationId",
                schema: "pumi",
                table: "interactions");
        }
    }
}
