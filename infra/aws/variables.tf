variable "aws_region" {
  type        = string
  description = "AWS region for this environment."
}

variable "ses_email_domain" {
  type        = string
  description = "Amazon SES domain for account email, or null to leave SES disabled."
  default     = null

  validation {
    condition     = var.ses_email_domain == null ? true : can(regex("^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$", var.ses_email_domain))
    error_message = "Use a lowercase DNS domain without a trailing dot."
  }
}

variable "ses_manage_identity" {
  type        = bool
  description = "Whether this environment manages the SES identity. Set false to use an existing verified identity in the same AWS account and region."
  default     = true
}

variable "project" {
  type        = string
  description = "Short, account-unique resource prefix."
  default     = "nucb"
}

variable "environment" {
  type        = string
  description = "Deployment environment, such as staging or production."
  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment must be staging or production."
  }
}

variable "prototype_path" {
  type        = string
  sensitive   = true
  description = "A root path (/) or high-entropy path beginning with /. A discovery barrier, not authentication."
  validation {
    condition     = var.prototype_path == "/" || can(regex("^/[A-Za-z0-9_-]{24,}$", var.prototype_path))
    error_message = "prototype_path must be /, or one slash followed by at least 24 URL-safe random characters with no trailing slash."
  }
}

variable "ssh_public_key_path" {
  type        = string
  description = "Absolute path to the public SSH key used for EC2 access."
}

variable "ssh_allowed_cidr" {
  type        = string
  description = "IPv4 CIDR allowed to reach EC2 SSH. Set this explicitly to the deployment operator's egress range."
  validation {
    condition     = can(regex("^[0-9]+\\.[0-9]+\\.[0-9]+\\.[0-9]+/[0-9]+$", var.ssh_allowed_cidr)) && can(cidrhost(var.ssh_allowed_cidr, 0))
    error_message = "ssh_allowed_cidr must be a valid IPv4 CIDR."
  }
}

variable "instance_type" {
  type        = string
  description = "ARM instance size."
  default     = "t4g.micro"
}

variable "volume_size_gib" {
  type        = number
  description = "Encrypted EBS storage for PostgreSQL and container images."
  default     = 30
}

variable "backup_retention_days" {
  type        = number
  description = "Days to retain PostgreSQL dumps in S3."
  default     = 14
}

variable "backup_alert_email" {
  type        = string
  default     = null
  nullable    = true
  description = "Operator email for backup failures and missed daily runs; confirm the SNS subscription after apply."
}

variable "custom_domain_name" {
  type        = string
  default     = null
  nullable    = true
  description = "One production hostname (apex or subdomain) to request a CloudFront certificate for. DNS remains outside this Terraform state."
  validation {
    condition     = var.custom_domain_name == null || can(regex("^[a-z0-9-]+(\\.[a-z0-9-]+)+$", var.custom_domain_name))
    error_message = "custom_domain_name must be a lowercase hostname without a scheme, path, or trailing dot."
  }
}

variable "custom_domain_enabled" {
  type        = bool
  default     = false
  description = "Attach the issued custom-domain certificate and alias to CloudFront after manual DNS validation."
}
