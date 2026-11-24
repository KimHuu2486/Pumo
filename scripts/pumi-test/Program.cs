// Purpose: Populate the disposable PostgreSQL database for the Pumi manual test guide.
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Pumo.BuildingBlocks.Infrastructure;
using Pumo.Identity;
using Pumo.Ledger;
using Pumo.Notifications;
using Pumo.Planning;
using Pumo.Shared;

const string email = "pumi-test@example.test";
const string password = "PumoLocal!2026";
var connectionString = Environment.GetEnvironmentVariable("ConnectionStrings__Pumo")
    ?? throw new InvalidOperationException("Thiếu PostgreSQL test.");
var connection = new NpgsqlConnectionStringBuilder(connectionString);
if (connection.Host != "127.0.0.1" || connection.Database != "pumo_live_test")
{
    throw new InvalidOperationException("Chỉ tạo dữ liệu mẫu trong PostgreSQL test cục bộ.");
}

var services = new ServiceCollection();
services.AddLogging();
services.AddSingleton(TimeProvider.System);
services.AddModulePostgres(connectionString);
services.AddNotificationsModule(new ConfigurationBuilder().Build());
services.AddIdentityModule();
services.AddLedgerModule();
services.AddPlanningModule();

await using var provider = services.BuildServiceProvider();
await using var scope = provider.CreateAsyncScope();
var store = scope.ServiceProvider.GetRequiredService<IIdentityStore>();
var hasher = scope.ServiceProvider.GetRequiredService<IPasswordHasherPort>();
var user = new Account
{
    Id = Guid.NewGuid(),
    Email = email,
    Name = "Tài khoản test Pumi",
    PasswordHash = hasher.Hash(email, password)
};
await store.AddAccountAsync(user, CancellationToken.None);
await store.SaveChangesAsync(CancellationToken.None);

var wallets = scope.ServiceProvider.GetRequiredService<WalletService>();
await wallets.CreateWalletAsync(user.Id, "Tiền mặt", 1_000_000);
var food = await wallets.CreatePurposeAsync(user.Id, "Ăn uống");
await wallets.CreatePurposeAsync(user.Id, "Đi lại");

var today = BusinessCalendar.Today(TimeProvider.System);
var planning = scope.ServiceProvider.GetRequiredService<PlanningWorkflow>();
var period = await planning.CreatePeriodAsync(user.Id, new DateOnly(today.Year, today.Month, 1), "monthly");
await planning.ChangeAllocationAsync(user.Id, period.Id, Guid.NewGuid(), null, food.Id, 300_000);

Console.WriteLine($"Email: {email}");
Console.WriteLine($"Mật khẩu: {password}");
