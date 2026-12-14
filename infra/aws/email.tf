locals {
  ses_email_from = var.ses_email_domain == null ? null : "no-reply@${var.ses_email_domain}"
}

resource "aws_sesv2_email_identity" "account_email" {
  count          = var.ses_email_domain != null && var.ses_manage_identity ? 1 : 0
  email_identity = var.ses_email_domain

  lifecycle {
    ignore_changes = [configuration_set_name]
  }
}

data "aws_sesv2_email_identity" "shared" {
  count          = var.ses_email_domain != null && !var.ses_manage_identity ? 1 : 0
  email_identity = var.ses_email_domain

  lifecycle {
    postcondition {
      condition     = self.verified_for_sending_status
      error_message = "The shared SES identity must already be verified for sending."
    }
  }
}

resource "aws_iam_role_policy" "account_email" {
  count = var.ses_email_domain == null ? 0 : 1
  name  = "send-account-email"
  role  = aws_iam_role.instance.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = "ses:SendEmail"
      Resource = concat(
        data.aws_sesv2_email_identity.shared[*].arn,
        aws_sesv2_email_identity.account_email[*].arn,
        [
          for identity in aws_sesv2_email_identity.account_email :
          replace(identity.arn, ":identity/${var.ses_email_domain}", ":configuration-set/${identity.configuration_set_name}")
          if identity.configuration_set_name != null
        ]
      )
      Condition = { StringEquals = { "ses:FromAddress" = local.ses_email_from } }
    }]
  })
}

output "ses_email_from" {
  description = "Account email sender configured for the application."
  value       = local.ses_email_from
  depends_on  = [aws_iam_role_policy.account_email]
}

output "ses_dkim_records" {
  description = "Easy DKIM CNAME records to publish in the sender domain's public DNS zone."
  value = flatten([
    for identity in aws_sesv2_email_identity.account_email : [
      for token in identity.dkim_signing_attributes[0].tokens : {
        name  = "${token}._domainkey.${var.ses_email_domain}."
        value = "${token}.dkim.amazonses.com."
      }
    ]
  ])
}
