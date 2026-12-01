# Chordly Studio sign-in page

## Design reference

Center a dark, translucent sign-in card over a warm music-studio image. Use piano keys on the left, an acoustic guitar on the right, and soft amber lighting. Keep the area behind the form dark enough for readable labels and errors. Use an amber primary button, an outlined Google button, and a subtle border around the card. On phones, keep the whole form in one column and crop the background around it.

## Screen adaptation

| Screen | Layout |
| --- | --- |
| Phone portrait | Use a single-column card with at least 16 px of side spacing. Keep fields and action buttons full-width, with touch targets at least 44 px tall. Crop the studio image around the card. |
| Phone landscape or short window | Use compact vertical spacing and let the page scroll from the top. Keep the focused field, error messages, and submit button reachable when the on-screen keyboard is open. |
| Tablet | Center the same single-column card with a maximum width of about 440 px. Show more of the studio image around it. |
| Laptop and desktop | Keep the card centered at the same maximum width and let the backdrop fill the viewport. Frame the piano and guitar around the form where the crop allows. |

Base layout changes on available viewport space. Respect phone safe-area insets and allow text, links, and error messages to wrap. Verify the form at 320 px wide, in both phone orientations, with the keyboard open, and at 200% browser zoom.

## Sign-in screen

1. Show the Chordly Studio logo and **Welcome back**.
2. Show labeled **Email** and **Password** fields. The password visibility toggle should be keyboard accessible and start with the password hidden. Use email as the identifier because the backend accepts email credentials.
3. Put **Forgot password?** near the password field and **Sign in** below it.
4. Below an **or** divider, show **Continue with Google** with the Google icon and a visible text label.
5. Show **Create account** and **Use an email link** as secondary actions. Offer **Resend confirmation** when email confirmation is needed.

The reference includes **Remember me**. Leave it out until session persistence can be controlled by that setting.

## Authentication

| Action | Existing backend | Frontend behavior |
| --- | --- | --- |
| Sign in | `POST /api/auth/login` | Submit email and password. Open the signed-in homepage on success. |
| Continue with Google | `POST /api/auth/google`, then `/auth/callback` | Redirect to the URL returned by the API. The callback completes sign-in before returning to Chordly. |
| Create account | `POST /api/auth/register` | Require a password of at least 12 characters and show the email confirmation instructions. |
| Use an email link | `POST /api/auth/email-link` | Request a sign-in link for an existing account and show a generic confirmation. |
| Resend confirmation | `POST /api/auth/resend-confirmation` | Request another confirmation email. |
| Forgot password | `POST /api/auth/reset`, `POST /api/auth/confirm`, and `POST /api/auth/password` | Add the recovery screens. Request a reset email, verify the recovery token, then let the user choose a new password. |

The existing sign-in screen already includes **Continue with Google**. Keep that flow in the redesigned page. Google sign-in requires the Google provider to be enabled in Supabase and the app’s `/auth/callback` URL to be allowed for the configured `APP_ORIGIN`.

## Acceptance checks

- Email sign-in opens the homepage. Invalid credentials and unconfirmed email have actionable messages.
- Google sign-in returns to Chordly after consent. Canceling or failing sign-in lets the user retry.
- Registration, email-link sign-in, and password recovery work from their respective screens.
- Keyboard focus is visible, fields have labels, and users get an in-place message when a request is pending or fails.
- The form fits on a phone in portrait mode and remains readable over the background.
