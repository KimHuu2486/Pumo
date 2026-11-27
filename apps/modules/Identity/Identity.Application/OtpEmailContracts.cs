// Purpose: Define the OTP email delivery port and transport exception for Identity verification workflows.
namespace Pumo.Identity;

/// <summary>Port for delivering verification OTP codes via an external email transport.</summary>
public interface IOtpEmailSender
{
    /// <summary>Gets whether the underlying email transport is configured and ready to send OTP codes.</summary>
    bool IsConfigured { get; }

    /// <summary>Sends a verification code for account registration or password recovery.</summary>
    Task SendOtpAsync(VerificationCode issued, bool isPasswordReset, CancellationToken ct = default);
}

/// <summary>Raised when an external OTP email transport fails so Identity endpoints can return HTTP 503.</summary>
public sealed class OtpDeliveryException : Exception
{
    /// <summary>Initializes a new instance of <see cref="OtpDeliveryException"/>.</summary>
    public OtpDeliveryException() : base("OTP email delivery failed.")
    {
    }

    /// <summary>Initializes a new instance of <see cref="OtpDeliveryException"/> with a custom message.</summary>
    public OtpDeliveryException(string message) : base(message)
    {
    }

    /// <summary>Initializes a new instance of <see cref="OtpDeliveryException"/> with its transport cause.</summary>
    public OtpDeliveryException(Exception cause) : base("OTP email delivery failed.", cause)
    {
    }

    /// <summary>Initializes a new instance of <see cref="OtpDeliveryException"/> with a custom message and cause.</summary>
    public OtpDeliveryException(string message, Exception cause) : base(message, cause)
    {
    }
}
