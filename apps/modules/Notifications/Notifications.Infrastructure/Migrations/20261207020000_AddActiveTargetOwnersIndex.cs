using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pumo.Notifications.Migrations
{
    /// <inheritdoc />
    public partial class AddActiveTargetOwnersIndex : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateIndex(
                name: "ix_notifications_active_target_owners",
                schema: "notifications",
                table: "notifications",
                columns: new[] { "TargetType", "UserId" },
                filter: "\"ConditionActive\"");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_notifications_active_target_owners",
                schema: "notifications",
                table: "notifications");
        }
    }
}
