locals {
  name                 = "${var.project}-${var.environment}"
  backup_key           = "${var.project}/${var.environment}"
  custom_domain_active = var.custom_domain_enabled && var.custom_domain_name != null
}

data "aws_vpc" "default" {
  default = true
}

data "aws_subnets" "default" {
  filter {
    name   = "vpc-id"
    values = [data.aws_vpc.default.id]
  }
  filter {
    name   = "default-for-az"
    values = ["true"]
  }
}

data "aws_ec2_managed_prefix_list" "cloudfront" {
  name = "com.amazonaws.global.cloudfront.origin-facing"
}

data "aws_cloudfront_origin_request_policy" "all_viewer" {
  name = "Managed-AllViewer"
}

data "aws_ssm_parameter" "al2023_arm" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64"
}

provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"

  default_tags {
    tags = {
      Application = var.project
      Environment = var.environment
      ManagedBy   = "terraform"
      Purpose     = "nucb-prototype"
    }
  }
}

# CloudFront requires a viewer certificate from us-east-1. The DNS validation
# record is managed directly in the public Route 53 hosted zone.
resource "aws_acm_certificate" "viewer" {
  count             = var.custom_domain_name == null ? 0 : 1
  provider          = aws.us_east_1
  domain_name       = var.custom_domain_name
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_s3_bucket" "backups" {
  bucket_prefix = "${local.name}-backup-"
}

resource "aws_s3_bucket" "assets" {
  bucket_prefix = "${local.name}-assets-"
}

resource "aws_s3_bucket_public_access_block" "assets" {
  bucket                  = aws_s3_bucket.assets.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "assets" {
  bucket = aws_s3_bucket.assets.id
  versioning_configuration { status = "Enabled" }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "assets" {
  bucket = aws_s3_bucket.assets.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}

resource "aws_s3_bucket_public_access_block" "backups" {
  bucket                  = aws_s3_bucket.backups.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "backups" {
  bucket = aws_s3_bucket.backups.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "backups" {
  bucket = aws_s3_bucket.backups.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "backups" {
  bucket = aws_s3_bucket.backups.id
  rule {
    id     = "retain-prototype-backups"
    status = "Enabled"
    filter {}
    expiration {
      days = var.backup_retention_days
    }
    noncurrent_version_expiration {
      noncurrent_days = 7
    }
  }
}

resource "aws_iam_role" "instance" {
  name = "${local.name}-instance"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ec2.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "backups" {
  name = "write-backups"
  role = aws_iam_role.instance.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["s3:GetObject", "s3:PutObject"]
      Resource = "${aws_s3_bucket.backups.arn}/${local.backup_key}/*"
    }]
  })
}

resource "aws_iam_role_policy" "backup_metrics" {
  name = "publish-backup-metrics"
  role = aws_iam_role.instance.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = ["cloudwatch:PutMetricData"]
      Resource  = "*"
      Condition = { StringEquals = { "cloudwatch:namespace" = "Nucb/Backups" } }
    }]
  })
}

resource "aws_sns_topic" "backup_alerts" {
  name = "${local.name}-backup-alerts"
}

resource "aws_sns_topic_subscription" "backup_alert_email" {
  count     = var.backup_alert_email == null ? 0 : 1
  topic_arn = aws_sns_topic.backup_alerts.arn
  protocol  = "email"
  endpoint  = var.backup_alert_email
}

resource "aws_cloudwatch_metric_alarm" "backup_failed" {
  alarm_name          = "${local.name}-backup-failed"
  alarm_description   = "A verified database backup run failed."
  namespace           = "Nucb/Backups"
  metric_name         = "BackupFailed"
  statistic           = "Sum"
  period              = 86400
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  dimensions          = { Environment = var.environment }
  alarm_actions       = [aws_sns_topic.backup_alerts.arn]
}

resource "aws_cloudwatch_metric_alarm" "backup_daily_missing" {
  alarm_name          = "${local.name}-backup-daily-missing"
  alarm_description   = "No successful verified daily database backup was recorded in the last 24 hours."
  namespace           = "Nucb/Backups"
  metric_name         = "BackupVerified"
  statistic           = "Sum"
  period              = 86400
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "LessThanThreshold"
  treat_missing_data  = "breaching"
  dimensions          = { Environment = var.environment, Reason = "daily" }
  alarm_actions       = [aws_sns_topic.backup_alerts.arn]
}

resource "aws_cloudwatch_metric_alarm" "backup_cleanup_failed" {
  alarm_name          = "${local.name}-backup-cleanup-failed"
  alarm_description   = "A verified backup completed but its live sentinel cleanup failed."
  namespace           = "Nucb/Backups"
  metric_name         = "BackupCleanupFailed"
  statistic           = "Sum"
  period              = 86400
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  dimensions          = { Environment = var.environment }
  alarm_actions       = [aws_sns_topic.backup_alerts.arn]
}

resource "aws_iam_role_policy" "assets" {
  name = "private-document-assets"
  role = aws_iam_role.instance.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
      Resource = "${aws_s3_bucket.assets.arn}/assets/*"
    }]
  })
}

resource "aws_iam_instance_profile" "app" {
  name = local.name
  role = aws_iam_role.instance.name
}

resource "aws_key_pair" "deployer" {
  key_name   = "${local.name}-deployer"
  public_key = file(var.ssh_public_key_path)
}

resource "aws_security_group" "app" {
  name        = local.name
  description = "CloudFront-only web origin and SSH from the deployer"
  vpc_id      = data.aws_vpc.default.id

  ingress {
    description     = "CloudFront origin-facing servers"
    from_port       = 8080
    to_port         = 8080
    protocol        = "tcp"
    prefix_list_ids = [data.aws_ec2_managed_prefix_list.cloudfront.id]
  }
  ingress {
    description = "SSH"
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = [var.ssh_allowed_cidr]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "random_password" "database" {
  length  = 32
  special = false
}

resource "random_password" "backup_sentinel" {
  length  = 48
  special = false
}

resource "aws_instance" "app" {
  ami                         = data.aws_ssm_parameter.al2023_arm.value
  instance_type               = var.instance_type
  subnet_id                   = data.aws_subnets.default.ids[0]
  vpc_security_group_ids      = [aws_security_group.app.id]
  iam_instance_profile        = aws_iam_instance_profile.app.name
  key_name                    = aws_key_pair.deployer.key_name
  associate_public_ip_address = true

  root_block_device {
    encrypted   = true
    volume_type = "gp3"
    volume_size = var.volume_size_gib
  }
  metadata_options {
    http_tokens                 = "required"
    http_put_response_hop_limit = var.ses_email_domain == null ? null : 2
  }

  user_data_replace_on_change = false
  user_data = templatefile("${path.module}/templates/user-data.sh.tftpl", {
    database_password = random_password.database.result
    backup_bucket     = aws_s3_bucket.backups.bucket
    backup_prefix     = local.backup_key
    asset_bucket      = aws_s3_bucket.assets.bucket
    prototype_path    = var.prototype_path
    backup_token      = random_password.backup_sentinel.result
    environment       = var.environment
    aws_region        = var.aws_region
  })
  tags = { Name = local.name }

  lifecycle {
    ignore_changes = [ami, user_data]
  }
}

resource "aws_eip" "app" {
  domain = "vpc"
  tags   = { Name = local.name }
}

resource "aws_eip_association" "app" {
  allocation_id = aws_eip.app.id
  instance_id   = aws_instance.app.id
}

resource "aws_cloudfront_distribution" "app" {
  enabled             = true
  is_ipv6_enabled     = true
  comment             = local.name
  price_class         = "PriceClass_100"
  default_root_object = ""
  aliases             = local.custom_domain_active ? [var.custom_domain_name] : []

  origin {
    domain_name = "ec2-${replace(aws_eip.app.public_ip, ".", "-")}.${var.aws_region}.compute.amazonaws.com"
    origin_id   = "ec2-${local.name}"
    custom_origin_config {
      http_port              = 8080
      https_port             = 443
      origin_protocol_policy = "http-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  default_cache_behavior {
    target_origin_id         = "ec2-${local.name}"
    viewer_protocol_policy   = "redirect-to-https"
    allowed_methods          = ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad"
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer.id
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }
  viewer_certificate {
    cloudfront_default_certificate = !local.custom_domain_active
    acm_certificate_arn            = local.custom_domain_active ? aws_acm_certificate.viewer[0].arn : null
    ssl_support_method             = local.custom_domain_active ? "sni-only" : null
    minimum_protocol_version       = local.custom_domain_active ? "TLSv1.2_2021" : "TLSv1"
  }

  lifecycle {
    precondition {
      condition     = !var.custom_domain_enabled || var.custom_domain_name != null
      error_message = "Set custom_domain_name before enabling the custom domain."
    }
    precondition {
      condition     = local.custom_domain_active ? aws_acm_certificate.viewer[0].status == "ISSUED" : true
      error_message = "The us-east-1 ACM certificate must be ISSUED before attaching the custom domain to CloudFront."
    }
  }
  depends_on = [aws_eip_association.app]
}


# Separate default CloudFront hostname keeps draft cookies and account sessions
# on different origins without requiring another custom domain or certificate.
resource "aws_cloudfront_distribution" "workspace" {
  enabled         = true
  is_ipv6_enabled = true
  comment         = "${local.name}-draft-workspace"
  price_class     = "PriceClass_100"
  origin {
    domain_name = "ec2-${replace(aws_eip.app.public_ip, ".", "-")}.${var.aws_region}.compute.amazonaws.com"
    origin_id   = "ec2-${local.name}"
    custom_origin_config {
      http_port              = 8080
      https_port             = 443
      origin_protocol_policy = "http-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }
  default_cache_behavior {
    target_origin_id         = "ec2-${local.name}"
    viewer_protocol_policy   = "redirect-to-https"
    allowed_methods          = ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad"
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer.id
  }
  restrictions {
    geo_restriction { restriction_type = "none" }
  }
  viewer_certificate { cloudfront_default_certificate = true }
  depends_on = [aws_eip_association.app]
}
