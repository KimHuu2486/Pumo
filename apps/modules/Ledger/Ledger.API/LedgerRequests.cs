// Purpose: Define internal HTTP request and response payload records for Ledger, XePay and SePay endpoints.
namespace Pumo.Ledger.Api;

internal sealed record RestoreRequest(string? Name);
internal sealed record UnlinkRequest(string AccountId, long BalanceVnd);
internal sealed record CreateSourceWalletRequest(string Name, long OpeningBalanceVnd, string? SourceType, string? Color, string? Icon);
internal sealed record CreatePurposeWalletRequest(string Name, string? Color, string? Icon);
internal sealed record UpdateWalletRequest(string? Name, string? SourceType, bool? IsActive, string? Color, string? Icon, long? ConfirmedBalanceVnd = null);
internal sealed record SetPurposeStatusRequest(bool? IsActive);
internal sealed record CreateTransactionRequest(Guid RequestId, Guid SourceWalletId, Guid? PurposeWalletId, bool IsExpense, long AmountVnd, DateTimeOffset OccurredAt, string? Note);
internal sealed record ClassifyTransactionRequest(Guid? PurposeWalletId, string? Note = null, bool Skip = false, string? RememberPattern = null);
internal sealed record BatchClassifyRequest(IReadOnlyList<BatchClassifyItem> Items);
internal sealed record UpsertClassificationRuleRequest(string Pattern, bool IsExpense, Guid PurposeWalletId);
internal sealed record EditManualEntryRequest(long AmountVnd, DateTimeOffset OccurredAt, Guid? PurposeWalletId, string? Note, Guid? SourceWalletId = null);
internal sealed record PairTransferRequest(Guid OutgoingId, Guid IncomingId);
internal sealed record CreateCounterpartRequest(Guid LinkedEntryId, Guid ManualWalletId);
internal sealed record CreateManualTransferRequest(Guid RequestId, Guid FromWalletId, Guid ToWalletId, long AmountVnd, DateTimeOffset OccurredAt, string? Note);
internal sealed record TransferResult(Guid TransferId);
internal sealed record CreateXePayAccountRequest(string Institution, string Name, long OpeningBalanceVnd);
internal sealed record LinkBankAccountRequest(string AccountId, Guid? ExistingWalletId, string? Name, long? ExpectedManualBalanceVnd, long? ExpectedProviderBalanceVnd, long? InitialBalanceVnd = null);
internal sealed record StartSePayOAuthRequest(string RedirectUri);
internal sealed record StartSePayOAuthResponse(string AuthorizeUrl, string State, string CodeVerifier);
internal sealed record CompleteSePayOAuthRequest(string Code, string State, string RedirectUri, string? CodeVerifier = null);
