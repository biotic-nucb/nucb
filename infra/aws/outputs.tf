output "prototype_url" {
  description = "Share this complete URL with collaborators. It is intentionally not authentication."
  value = format(
    "https://%s%s",
    local.custom_domain_active ? var.custom_domain_name : aws_cloudfront_distribution.app.domain_name,
    var.prototype_path == "/" ? "/" : "${var.prototype_path}/"
  )
  sensitive = true
}

output "cloudfront_domain_name" {
  description = "Target for manual Route 53 alias A and AAAA records in the DNS-owning account."
  value       = aws_cloudfront_distribution.app.domain_name
}

output "cloudfront_distribution_id" {
  description = "Use with aws cloudfront wait distribution-deployed before switching DNS."
  value       = aws_cloudfront_distribution.app.id
}

output "custom_domain_certificate_arn" {
  description = "ACM certificate in us-east-1; check that it is ISSUED before enabling the hostname."
  value       = var.custom_domain_name == null ? null : aws_acm_certificate.viewer[0].arn
}

output "custom_domain_validation_records" {
  description = "Create these ACM DNS-validation CNAMEs in the DNS-owning account, then leave them for certificate renewal."
  value = var.custom_domain_name == null ? [] : [
    for record in aws_acm_certificate.viewer[0].domain_validation_options : {
      name  = record.resource_record_name
      type  = record.resource_record_type
      value = record.resource_record_value
    }
  ]
}

output "instance_id" { value = aws_instance.app.id }
output "instance_public_ip" { value = aws_eip.app.public_ip }
output "backup_bucket" { value = aws_s3_bucket.backups.bucket }
output "asset_bucket" { value = aws_s3_bucket.assets.bucket }


output "workspace_origin" {
  description = "Isolated draft editor URL, including the deployment base path."
  sensitive   = true
  value       = "https://${aws_cloudfront_distribution.workspace.domain_name}${var.prototype_path == "/" ? "" : var.prototype_path}"
}
output "workspace_domain_name" {
  description = "Host matched by the restricted workspace reverse proxy."
  value       = aws_cloudfront_distribution.workspace.domain_name
}
