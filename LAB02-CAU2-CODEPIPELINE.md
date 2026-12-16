# Bài thực hành 02, câu 2 — CloudFormation + CodeBuild + CodePipeline

## Kiến trúc pipeline

```text
CodeCommit (nhánh main)
   │  push → EventBridge rule tự khởi chạy pipeline
   ▼
CodePipeline V2: <stack>-pipeline
   ├─ Source  : lấy mã từ CodeCommit (CODE_ZIP)
   ├─ Build   : CodeBuild <stack>-validate
   │             1. prepare_build.py  → template-configuration.json + .taskcat.yml
   │             2. cfn-lint           → root.yaml + 3 module
   │             3. cloudformation package → đẩy nested template lên S3, sinh packaged.yaml
   │             4. cfn-lint           → packaged.yaml
   │             5. taskcat test run   → tạo stack thử thật, chờ CREATE_COMPLETE, rồi xóa
   └─ Deploy  : CloudFormation CREATE_UPDATE stack nt548-cfn-lab02 từ packaged.yaml
                 (VPC, Subnets, IGW, NAT Gateway, Route Tables, Security Groups, 2 EC2)
```

| File | Vai trò |
|---|---|
| [lab01/cloudformation/cicd/pipeline.yaml](lab01/cloudformation/cicd/pipeline.yaml) | Template tạo toàn bộ CI/CD: S3 artifact bucket, CodeCommit repo, CodeBuild project, CodePipeline, EventBridge rule |
| [lab01/cloudformation/buildspec.yml](lab01/cloudformation/buildspec.yml) | Các bước CodeBuild: cfn-lint, package, TaskCat |
| [lab01/cloudformation/prepare_build.py](lab01/cloudformation/prepare_build.py) | Kiểm tra biến môi trường, sinh tham số cho TaskCat và cho bước Deploy |
| [lab01/cloudformation/root.yaml](lab01/cloudformation/root.yaml), [modules/](lab01/cloudformation/modules/) | Hạ tầng VPC/NAT/EC2/SG từ bài 1 (nested stacks) |

**Quyền IAM:** AWS Academy Learner Lab không cho tạo IAM role, nên CodeBuild, CodePipeline, CloudFormation và EventBridge đều dùng role có sẵn `LabRole`. Nếu chạy trên tài khoản AWS thường, truyền role riêng qua tham số `ServiceRoleArn`.

## Triển khai trong AWS Academy Learner Lab

Tất cả lệnh dưới đây chạy trong **AWS CloudShell** (Region **us-east-1**). CloudShell có sẵn AWS CLI, git và dùng credential của phiên lab.

### Bước 1 — Lấy mã nguồn

```bash
git clone https://github.com/LuanLuKim/nt548-labs.git
cd nt548-labs
git checkout <nhánh chứa câu 2>   # bỏ qua nếu đã merge vào main
```

### Bước 2 — Tạo stack CI/CD

Lấy IP công khai của **máy tính quản trị** (không phải IP của CloudShell). Trên Windows PowerShell: `(Invoke-RestMethod 'https://checkip.amazonaws.com').Trim()`.

```bash
aws cloudformation deploy \
  --region us-east-1 \
  --stack-name nt548-cicd \
  --template-file lab01/cloudformation/cicd/pipeline.yaml \
  --parameter-overrides SshCidr=<IP_QUAN_TRI>/32

aws cloudformation describe-stacks --region us-east-1 --stack-name nt548-cicd \
  --query "Stacks[0].Outputs" --output table
```

Các tham số khác có giá trị mặc định: repo `nt548-cfn-lab02`, nhánh `main`, stack đích `nt548-cfn-lab02`, key pair `vockey`, AMI Amazon Linux 2023 mới nhất (lấy từ SSM Parameter Store).

> Ngay sau khi tạo, CodePipeline tự chạy một lần và **stage Source sẽ báo lỗi** vì repo CodeCommit còn trống. Đây là hành vi bình thường; lần push ở bước 3 sẽ chạy lại pipeline.

Có thể tạo stack bằng giao diện: **CloudFormation → Create stack → Upload a template file** chọn `pipeline.yaml`, điền `SshCidr`, các tham số khác giữ nguyên.

### Bước 3 — Đẩy mã nguồn lên CodeCommit

```bash
git config --global credential.helper '!aws codecommit credential-helper $@'
git config --global credential.UseHttpPath true

git remote add codecommit https://git-codecommit.us-east-1.amazonaws.com/v1/repos/nt548-cfn-lab02
git push codecommit HEAD:main
```

Lần push này kích hoạt pipeline qua EventBridge. Mở URL trong output `PipelineConsoleUrl` để theo dõi. Thời gian tham khảo: Build khoảng 10–15 phút (TaskCat phải tạo và xóa một stack có NAT Gateway), Deploy khoảng 5 phút.

### Bước 4 — Chứng minh pipeline tự động

Sửa một thay đổi nhỏ, ví dụ thêm tag hoặc đổi mô tả trong `lab01/cloudformation/root.yaml`, rồi:

```bash
git commit -am "Thử kích hoạt pipeline"
git push codecommit HEAD:main
```

Pipeline phải tự chạy lại mà không cần bấm **Release change**.

## Kiểm tra kết quả

```bash
# Trạng thái từng stage của lần chạy gần nhất
aws codepipeline get-pipeline-state --region us-east-1 --name nt548-cicd-pipeline \
  --query "stageStates[].[stageName,latestExecution.status]" --output table

# Stack được triển khai và output hạ tầng
aws cloudformation describe-stacks --region us-east-1 --stack-name nt548-cfn-lab02 \
  --query "Stacks[0].[StackStatus,Outputs]"
```

Kỳ vọng: ba stage `Source`, `Build`, `Deploy` đều `Succeeded`; stack `nt548-cfn-lab02` ở trạng thái `CREATE_COMPLETE` (hoặc `UPDATE_COMPLETE`) cùng ba nested stack Network/Security/Compute. Các kịch bản SSH, ProxyJump và kiểm tra NAT trong [lab01/README.md](lab01/README.md) áp dụng được với output `PublicIp` và `PrivateIp` của stack này.

### Ảnh minh chứng cho báo cáo

1. **CodeCommit → Repositories → nt548-cfn-lab02 → Commits:** các commit đã push.
2. **CodePipeline → nt548-cicd-pipeline:** ba stage xanh, kèm **Execution history** có ít nhất hai lần chạy (lần đầu và lần chạy tự động ở bước 4).
3. **CodeBuild → Build history → log:** đoạn `cfn-lint` không lỗi; đoạn TaskCat báo test `infrastructure` ở `us-east-1` **CREATE_COMPLETE / PASS**; dòng `Phase complete: BUILD State: SUCCEEDED`.
4. **Báo cáo TaskCat:** tải artifact `BuildOutput` trong S3 bucket (output `ArtifactBucketName`), mở `taskcat_outputs/index.html`.
5. **CloudFormation → Stacks:** stack `nt548-cfn-lab02` và ba nested stack; tab **Resources** và **Outputs**.
6. **VPC/EC2 Console:** VPC `10.10.0.0/16`, hai subnet, NAT Gateway `Available`, hai route table, hai Security Group, hai EC2 `nt548-cfn-public` và `nt548-cfn-private` ở trạng thái `Running`.

Ảnh chứa IP, Account ID nên lưu trong báo cáo, không commit lên repository.

## Xử lý sự cố

| Hiện tượng | Nguyên nhân / cách xử lý |
|---|---|
| Tạo stack `nt548-cicd` lỗi ở `Repository` | Tài khoản không được dùng CodeCommit. Chụp lỗi lại cho báo cáo và báo giảng viên; có thể đổi stage Source sang S3 hoặc GitHub (CodeConnections). |
| Push xong nhưng pipeline không tự chạy | EventBridge chưa gọi được pipeline. Bấm **Release change** để chạy tay và kiểm tra rule `nt548-cicd-SourceChangeRule-*` trong EventBridge. |
| Build lỗi ở `prepare_build.py` | Thiếu hoặc sai biến môi trường. Cập nhật tham số của stack `nt548-cicd` (SshCidr phải là `/32`). |
| TaskCat báo `CREATE_FAILED` | Xem log CodeBuild và `taskcat_outputs`. Thường gặp: vượt hạn mức Elastic IP/EC2 khi stack Terraform câu 1 vẫn đang chạy. Xóa bớt tài nguyên rồi chạy lại. Nếu stack `tCaT-*` còn sót, xóa thủ công trong CloudFormation. |
| Deploy lỗi `ROLLBACK_COMPLETE` | Xóa stack `nt548-cfn-lab02`, sửa nguyên nhân rồi **Retry** stage Deploy. |

## Thu hồi tài nguyên

```bash
aws cloudformation delete-stack --region us-east-1 --stack-name nt548-cfn-lab02
aws cloudformation wait stack-delete-complete --region us-east-1 --stack-name nt548-cfn-lab02
```

Sau đó mở **S3 → bucket trong output `ArtifactBucketName` → Empty** (bucket có versioning, nút Empty xóa cả các phiên bản cũ), rồi xóa stack CI/CD:

```bash
aws cloudformation delete-stack --region us-east-1 --stack-name nt548-cicd
```

Xóa stack CI/CD cũng xóa repo CodeCommit; sao lưu trước nếu cần.
