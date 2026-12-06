# Cloudflare infrastructure (Terraform)

`infra/terraform` provisions the resources the backend Worker binds to, for `production` and `staging`:

| Resource | Production | Staging |
|---|---|---|
| D1 | `fitwear-d1` | `fitwear-d1-staging` |
| KV | `fitwear_kv` | `fitwear_kv_staging` |
| R2 | `fitwear-meal-images` | `fitwear-meal-images-staging` |
| Queues | `fitwear-email`, `fitwear-email-dlq` | `fitwear-email-staging`, `fitwear-email-staging-dlq` |

Not managed here: the Worker script, cron triggers, queue consumers and secrets. `wrangler deploy` owns those.

## Usage

```sh
cd infra/terraform
export CLOUDFLARE_API_TOKEN=...        # needs D1, KV, R2 and Queues edit permissions
cp terraform.tfvars.example terraform.tfvars   # set account_id
terraform init
terraform plan
terraform apply
```

State is stored in the R2 bucket `fitwear-terraform-state` (created with `wrangler r2 bucket create`, outside Terraform). The S3 backend needs an R2 key pair. With an account API token, the access key ID is the token's ID (`GET /accounts/<id>/tokens/verify`) and the secret is the SHA-256 of the token value:

```sh
export AWS_ACCESS_KEY_ID=<token id>
export AWS_SECRET_ACCESS_KEY=$(printf %s "$CLOUDFLARE_API_TOKEN" | sha256sum | cut -d' ' -f1)
```

## Existing resources

The existing D1, KV, R2 and queue resources were adopted into state with one-off `import` blocks, which were then removed. To adopt another resource, add an `import` block (`to = <address>`, `id = "<account_id>/<id>"`), apply, then delete the block. If a resource is recreated, copy the new IDs from `terraform output` into `apps/backend/wrangler.json`.
