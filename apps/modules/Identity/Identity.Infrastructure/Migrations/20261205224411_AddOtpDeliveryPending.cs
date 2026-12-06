using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Pumo.Identity.Migrations
{
    /// <inheritdoc />
    public partial class AddOtpDeliveryPending : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "DeliveryPending",
                schema: "identity",
                table: "otp_challenges",
                type: "boolean",
                nullable: false,
                defaultValue: false);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "DeliveryPending",
                schema: "identity",
                table: "otp_challenges");
        }
    }
}
