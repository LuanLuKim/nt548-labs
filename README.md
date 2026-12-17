# NT548 — Bài thực hành DevOps cơ bản

Đây là kho lưu trữ các bài thực hành của nhóm cho môn **NT548** tại Trường Đại học Công nghệ Thông tin (UIT). Mỗi bài lab có một thư mục riêng chứa mã nguồn và hướng dẫn thực hành.

## Các bài lab

- [Lab 01 — Infrastructure as Code (IaC)](lab01/README.md) — Triển khai hạ tầng mạng trên AWS bằng Terraform và AWS CloudFormation.
- [Lab 03 — Microservices và giám sát trên Kubernetes](lab03/README.md) — Triển khai frontend, catalog và orders, theo dõi bằng Prometheus, Grafana và Alertmanager.

## GitHub Actions cho Terraform (bài thực hành 02, câu 1)

Workflow [terraform-lab01.yml](.github/workflows/terraform-lab01.yml) tự chạy kiểm tra định dạng, cú pháp, test Terraform và Checkov khi mã Terraform được đẩy lên nhánh `main` hoặc `lab02-github-actions`. Checkov hiện còn các cảnh báo cần phân loại; workflow ghi số lượng cảnh báo vào phần Summary và chỉ dừng khi không phân tích được mã Terraform. Kết quả Checkov không được coi là đã đạt toàn bộ chính sách.

Chi tiết 12 cảnh báo và danh sách ảnh minh chứng cần chụp trên AWS Console: [LAB02-CAU1-CHECKOV.md](LAB02-CAU1-CHECKOV.md).

Để triển khai trong AWS Academy Learner Lab:

1. Hoàn tất việc chuyển state cục bộ sang S3 backend trong `lab01/terraform/backend.tf`. Kiểm tra `terraform state list` vẫn có 18 tài nguyên trước khi dùng workflow triển khai.
2. Tại GitHub repository, mở **Settings → Secrets and variables → Actions**. Tạo ba **repository secrets** `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` từ mục **AWS Details → AWS CLI** của phiên lab đang chạy. Tạo ba **repository variables** `SSH_CIDR` (IP quản trị dạng `/32`), `AMI_ID` (AMI hợp lệ ở `us-east-1`) và `EC2_KEY_NAME` (tên EC2 key pair, ví dụ `vockey`). Không đưa khóa AWS, `terraform.tfvars` hoặc state lên Git.
3. Mở **Actions → Terraform Lab 01 → Run workflow**, bật `deploy` để chạy `plan` rồi `apply`. Workflow dừng nếu plan có thao tác xóa tài nguyên. Sau khi chạy, kiểm tra Terraform outputs và tài nguyên trên AWS Console.

Credential của Learner Lab hết hạn theo phiên. Cập nhật cả ba secrets khi khởi động phiên mới trước khi chạy deploy.

## CloudFormation + CodeBuild + CodePipeline (bài thực hành 02, câu 2)

Template [pipeline.yaml](lab01/cloudformation/cicd/pipeline.yaml) tạo repo CodeCommit, CodeBuild project và CodePipeline 3 stage:

1. **Source:** lấy mã từ CodeCommit, nhánh `main`. Mỗi lần push sẽ tự kích hoạt pipeline qua EventBridge.
2. **Build:** CodeBuild chạy [buildspec.yml](lab01/cloudformation/buildspec.yml), gồm `cfn-lint`, `aws cloudformation package` và `taskcat test run`. TaskCat tạo stack thử thật, kiểm tra stack đạt `CREATE_COMPLETE`, rồi xóa stack đó.
3. **Deploy:** CloudFormation tạo hoặc cập nhật stack `nt548-cfn-lab02`, gồm VPC, NAT Gateway, Route Tables, Security Groups và EC2.

Hướng dẫn triển khai bằng CloudShell, kiểm tra kết quả, danh sách ảnh minh chứng và cách thu hồi tài nguyên: [LAB02-CAU2-CODEPIPELINE.md](LAB02-CAU2-CODEPIPELINE.md).

## Jenkins + Docker + Kubernetes (bài thực hành 02, câu 3)

Jenkins kiểm thử hai microservice, kiểm tra SonarQube Quality Gate, build Docker image, triển khai lên Minikube và gọi API để xác minh. Xem [hướng dẫn cài đặt, chạy và lấy minh chứng trên Ubuntu WSL2](lab02/microservices/README.md).

## Prometheus + Grafana + Alertmanager (bài thực hành 03)

Triển khai ba microservice trên kind với Cilium, giám sát tài nguyên Kubernetes và metrics HTTP, truy cập HTTPS và gửi cảnh báo qua Slack/Gmail. Xem [LAB03-MONITORING.md](LAB03-MONITORING.md) để đối chiếu cấu hình và minh chứng theo từng câu, hoặc [hướng dẫn triển khai chi tiết](lab03/README.md).
