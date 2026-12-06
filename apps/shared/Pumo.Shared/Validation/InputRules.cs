// Purpose: Share pure FluentValidation rules across module services without database or HTTP dependencies.
using System.Collections.Frozen;
using System.Net.Mail;
using System.Text.RegularExpressions;
using FluentValidation;
using FluentValidation.Results;

namespace Pumo.Shared.Validation;

/// <summary>Shared input validation constants, compiled predicates and reusable FluentValidation rules.</summary>
public static partial class InputRules
{
    /// <summary>Maximum single monetary value in VND (10^15 VND, safely within IEEE-754 safe integer range and Int64 sum headroom).</summary>
    public const long MaxVnd = 1_000_000_000_000_000L;

    /// <summary>Canonical allowlist of icon identifiers shared by source wallets, purpose wallets and savings goals.</summary>
    public static IReadOnlySet<string> AllowedAppearanceIcons { get; } = FrozenSet.ToFrozenSet(
        ["wallet", "cash", "bank", "ewallet", "food", "shopping", "home", "travel", "target"],
        StringComparer.Ordinal);

    public static IValidator<string?> Name { get; } = new RequiredTextValidator(nameof(Name), 100, "Tên");
    public static IValidator<string?> Reason { get; } = new RequiredTextValidator(nameof(Reason), 500, "Lý do");
    public static IValidator<string?> Email { get; } = new EmailInputValidator();
    public static IValidator<string?> Password { get; } = new PasswordInputValidator();
    public static IValidator<string?> CurrentPassword { get; } = new CurrentPasswordInputValidator();
    public static IValidator<long> PositiveAmount { get; } = new InlineValidator<long>
    {
        rules => rules.RuleFor(amount => amount)
            .GreaterThan(0).WithMessage("Số tiền phải lớn hơn 0.")
            .LessThanOrEqualTo(MaxVnd).WithMessage("Số tiền vượt giới hạn cho phép.")
            .OverridePropertyName("AmountVnd")
    };

    public static IValidator<long> OpeningBalance { get; } = new InlineValidator<long>
    {
        rules => rules.RuleFor(amount => amount)
            .GreaterThanOrEqualTo(0).WithMessage("Số dư ban đầu không được âm.")
            .LessThanOrEqualTo(MaxVnd).WithMessage("Số dư ban đầu vượt giới hạn cho phép.")
            .OverridePropertyName("OpeningBalanceVnd")
    };

    /// <summary>Checks whether a color string matches the strict 6-digit hexadecimal #RRGGBB format.</summary>
    public static bool IsValidHexColor(string? color) =>
        color is { Length: 7 } && HexColorRegex().IsMatch(color);

    /// <summary>Checks whether an appearance icon identifier is in the shared wallet/goal allowlist.</summary>
    public static bool IsValidAppearanceIcon(string? icon) =>
        icon is not null && AllowedAppearanceIcons.Contains(icon);

    /// <summary>Returns field errors and removes duplicate messages without retaining the submitted values.</summary>
    /// <param name="exception">The rejected input rules.</param>
    /// <returns>Errors keyed by request property name.</returns>
    public static Dictionary<string, string[]> Errors(ValidationException exception) => exception.Errors
        .GroupBy(error => error.PropertyName)
        .ToDictionary(group => group.Key, group => group.Select(error => error.ErrorMessage).Distinct().ToArray());

    [GeneratedRegex("^#[0-9a-fA-F]{6}$", RegexOptions.CultureInvariant, matchTimeoutMilliseconds: 250)]
    private static partial Regex HexColorRegex();
}

public abstract class TextInputValidator(string propertyName, string? displayLabel = null) : AbstractValidator<string?>
{
    /// <summary>Reports a missing scalar input as a field error instead of FluentValidation's null-model exception.</summary>
    /// <param name="context">The scalar validation request.</param>
    /// <param name="result">The accumulated errors.</param>
    /// <returns>Whether normal field rules should continue.</returns>
    protected override bool PreValidate(ValidationContext<string?> context, ValidationResult result)
    {
        if (context.InstanceToValidate is null)
        {
            result.Errors.Add(new ValidationFailure(propertyName, $"{displayLabel ?? propertyName} không được để trống."));
            return false;
        }

        if (context.InstanceToValidate.Contains('\0'))
        {
            result.Errors.Add(new ValidationFailure(propertyName, $"{displayLabel ?? propertyName} chứa ký tự không hợp lệ."));
            return false;
        }

        return true;
    }
}

public sealed class RequiredTextValidator : TextInputValidator
{
    /// <summary>Builds a required trimmed text rule for a named field.</summary>
    /// <param name="propertyName">The field to report.</param>
    /// <param name="maximumLength">The maximum trimmed length.</param>
    public RequiredTextValidator(string propertyName, int maximumLength, string? displayLabel = null) : base(propertyName, displayLabel)
    {
        RuleFor(value => value).Cascade(CascadeMode.Stop)
            .NotEmpty().WithMessage($"{displayLabel ?? propertyName} không được để trống.")
            .Must(value => value!.Trim().Length <= maximumLength)
            .WithMessage($"{displayLabel ?? propertyName} tối đa {maximumLength} ký tự.")
            .OverridePropertyName(propertyName);
    }
}

internal sealed class EmailInputValidator : TextInputValidator
{
    /// <summary>Builds the existing email policy; callers normalize before validation.</summary>
    public EmailInputValidator() : base("Email")
    {
        RuleFor(value => value).Cascade(CascadeMode.Stop).NotEmpty().WithMessage("Email không được để trống.")
            .MaximumLength(254).WithMessage("Email tối đa 254 ký tự.")
            .Must(value => MailAddress.TryCreate(value!, out var address) && address.Address == value &&
                value!.Count(character => character == '@') == 1 && address.Host.Contains('.'))
            .WithMessage("Email không hợp lệ.").OverridePropertyName("Email");
    }
}

internal sealed class PasswordInputValidator : TextInputValidator
{
    /// <summary>Builds the shared registration, reset and password change policy.</summary>
    public PasswordInputValidator() : base("Password", "Mật khẩu")
    {
        RuleFor(value => value).Cascade(CascadeMode.Stop).NotEmpty().WithMessage("Mật khẩu không được để trống.")
            .Length(8, 256).WithMessage("Mật khẩu phải từ 8 đến 256 ký tự.")
            .Must(value => value!.Any(char.IsUpper) && value.Any(char.IsLower) && value.Any(char.IsDigit) &&
                value.Any(character => char.IsPunctuation(character) || char.IsSymbol(character)))
            .WithMessage("Mật khẩu cần chữ hoa, chữ thường, số và ký tự đặc biệt.")
            .OverridePropertyName("Password");
    }
}

internal sealed class CurrentPasswordInputValidator : TextInputValidator
{
    /// <summary>Bounds an existing password without applying the new-password character policy.</summary>
    public CurrentPasswordInputValidator() : base("CurrentPassword", "Mật khẩu hiện tại") => RuleFor(value => value)
        .Length(1, 256).WithMessage("Mật khẩu hiện tại không hợp lệ.").OverridePropertyName("CurrentPassword");
}
